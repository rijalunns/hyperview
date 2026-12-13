import type { ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AppShell } from '@/components/layout/AppShell'
import { AIConsolePage } from '@/pages/AIConsolePage'
import { AlertRulesPage } from '@/pages/AlertRulesPage'
import { ApprovalsPage } from '@/pages/ApprovalsPage'
import { AuditLogPage } from '@/pages/AuditLogPage'
import { AutomationsPage } from '@/pages/AutomationsPage'
import { IncidentsPage } from '@/pages/IncidentsPage'
import { JobsPage } from '@/pages/JobsPage'
import { LogExplorerPage } from '@/pages/LogExplorerPage'
import { LoginPage } from '@/pages/LoginPage'
import { OverviewPage } from '@/pages/OverviewPage'
import { RecipesPage } from '@/pages/RecipesPage'
import { ReportsPage } from '@/pages/ReportsPage'
import { ServerDetailPage } from '@/pages/ServerDetailPage'
import { ServersPage } from '@/pages/ServersPage'
import { SettingsPage } from '@/pages/SettingsPage'
import { UptimePage } from '@/pages/UptimePage'
import { useAppStore } from '@/store/useAppStore'

const queryClient = new QueryClient()

function RequireAuth({ children }: { children: ReactNode }) {
  const isAuthenticated = useAppStore((s) => s.isAuthenticated)
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />
  }
  return <>{children}</>
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route
              path="/"
              element={
                <RequireAuth>
                  <AppShell />
                </RequireAuth>
              }
            >
              <Route index element={<OverviewPage />} />
              <Route path="servers" element={<ServersPage />} />
              <Route path="servers/:id" element={<ServerDetailPage />} />
              <Route path="uptime" element={<UptimePage />} />
              <Route path="logs" element={<LogExplorerPage />} />
              <Route path="incidents" element={<IncidentsPage />} />
              <Route path="console" element={<AIConsolePage />} />
              <Route path="approvals" element={<ApprovalsPage />} />
              <Route path="jobs" element={<JobsPage />} />
              <Route path="recipes" element={<RecipesPage />} />
              <Route path="automations" element={<AutomationsPage />} />
              <Route path="reports" element={<ReportsPage />} />
              <Route path="alerts" element={<AlertRulesPage />} />
              <Route path="audit" element={<AuditLogPage />} />
              <Route path="settings" element={<SettingsPage />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
        <Toaster richColors position="bottom-right" />
      </TooltipProvider>
    </QueryClientProvider>
  )
}

export default App
