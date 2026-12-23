const { app, BrowserWindow, dialog, shell } = require('electron');
const { spawn, execFileSync } = require('child_process');
const http = require('http');
const path = require('path');

const BACKEND_HOST = '127.0.0.1';
const BACKEND_PORT = 8000;
const HEALTH_URL = `http://${BACKEND_HOST}:${BACKEND_PORT}/api/health`;

let mainWindow = null;
let backendProcess = null;
let isQuitting = false;

function getBackendCommand() {
  if (app.isPackaged) {
    const exeName =
      process.platform === 'win32'
        ? 'swingdesk-backend.exe'
        : 'swingdesk-backend';
    return {
      command: path.join(process.resourcesPath, 'backend', exeName),
      args: ['--port', String(BACKEND_PORT)],
      cwd: path.join(app.getPath('userData'), 'data'),
    };
  }

  const repoRoot = path.resolve(__dirname, '..');
  const pythonBin =
    process.platform === 'win32'
      ? path.join(repoRoot, 'backend', '.venv', 'Scripts', 'python.exe')
      : path.join(repoRoot, 'backend', '.venv', 'bin', 'python');
  return {
    command: pythonBin,
    args: [path.join(repoRoot, 'backend', 'launcher.py'), '--port', String(BACKEND_PORT)],
    cwd: path.join(repoRoot, 'backend'),
  };
}

function checkHealth() {
  return new Promise((resolve) => {
    const req = http.get(HEALTH_URL, { timeout: 1000 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function waitForBackend(timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await checkHealth()) {
      return true;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

function startBackend() {
  const { command, args, cwd } = getBackendCommand();
  const dataDir = path.join(app.getPath('userData'), 'data');
  const dbPath = path.join(dataDir, 'swing_desk.db');

  backendProcess = spawn(command, args, {
    cwd: app.isPackaged ? path.dirname(command) : cwd,
    windowsHide: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      SWING_DESK_DATA_DIR: dataDir,
      SWING_DESK_DB_PATH: dbPath,
      SWING_DESK_HEADLESS: '1',
    },
  });

  backendProcess.on('exit', (code) => {
    backendProcess = null;
    if (!isQuitting && code !== 0 && code !== null) {
      dialog.showErrorBox(
        'Swing Desk Backend Exited',
        `The local Swing Desk backend stopped unexpectedly (exit code ${code}).`,
      );
      app.quit();
    }
  });
}

function stopBackend() {
  if (!backendProcess || !backendProcess.pid) return;
  const pid = backendProcess.pid;
  backendProcess = null;

  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    } catch {
      // Ignore if already exited
    }
  } else {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      // Ignore if already exited
    }
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: 'Swing Desk',
    backgroundColor: '#09090b',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  if (app.isPackaged) {
    mainWindow.loadFile(
      path.join(process.resourcesPath, 'frontend', 'dist', 'index.html'),
    );
  } else {
    const devUrl = process.env.SWING_DESK_DEV_URL;
    if (devUrl) {
      mainWindow.loadURL(devUrl);
    } else {
      mainWindow.loadFile(
        path.resolve(__dirname, '..', 'frontend', 'dist', 'index.html'),
      );
    }
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    const alreadyRunning = await checkHealth();
    if (!alreadyRunning) {
      startBackend();
      const ready = await waitForBackend();
      if (!ready) {
        dialog.showErrorBox(
          'Swing Desk Startup Error',
          'Timed out waiting for the local Swing Desk API server on http://127.0.0.1:8000.',
        );
        stopBackend();
        app.quit();
        return;
      }
    }
    createWindow();
  });

  app.on('before-quit', () => {
    isQuitting = true;
    stopBackend();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
