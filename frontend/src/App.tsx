import { Route, Routes } from 'react-router-dom';

export default function App() {
  return (
    <Routes>
      <Route
        path="*"
        element={
          <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
            <div className="card max-w-md p-6 text-center">
              <h1 className="text-2xl font-bold text-slate-900">PlayArena</h1>
              <p className="mt-2 text-sm text-slate-600">
                Sports Tournament Management Platform workspace initialized.
              </p>
            </div>
          </div>
        }
      />
    </Routes>
  );
}
