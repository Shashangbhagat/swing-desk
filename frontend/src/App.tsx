import { BrowserRouter, HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { BacktestPage } from './pages/BacktestPage';
import { DataSyncPage } from './pages/DataSyncPage';
import { JournalPage } from './pages/JournalPage';
import { PlannerPage } from './pages/PlannerPage';
import { PlaybookPage } from './pages/PlaybookPage';
import { RegimePage } from './pages/RegimePage';
import { ScreenerPage } from './pages/ScreenerPage';
import { SectorsPage } from './pages/SectorsPage';

const Router =
  import.meta.env.VITE_ELECTRON === 'true' ? HashRouter : BrowserRouter;

export function App() {
  return (
    <Router>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<RegimePage />} />
          <Route path="/sectors" element={<SectorsPage />} />
          <Route path="/screener" element={<ScreenerPage />} />
          <Route path="/planner" element={<PlannerPage />} />
          <Route path="/journal" element={<JournalPage />} />
          <Route path="/backtest" element={<BacktestPage />} />
          <Route path="/playbook" element={<PlaybookPage />} />
          <Route path="/data" element={<DataSyncPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Router>
  );
}

export default App;
