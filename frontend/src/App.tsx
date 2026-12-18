import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { DataSyncPage } from './pages/DataSyncPage';
import { JournalPage } from './pages/JournalPage';
import { PlannerPage } from './pages/PlannerPage';
import { RegimePage } from './pages/RegimePage';
import { ScreenerPage } from './pages/ScreenerPage';
import { SectorsPage } from './pages/SectorsPage';

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<RegimePage />} />
          <Route path="/sectors" element={<SectorsPage />} />
          <Route path="/screener" element={<ScreenerPage />} />
          <Route path="/planner" element={<PlannerPage />} />
          <Route path="/journal" element={<JournalPage />} />
          <Route path="/data" element={<DataSyncPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

export default App;
