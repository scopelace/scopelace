import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import { AuthGate } from './components/auth-gate';
import { Layout } from './components/layout';
import { AccessPage } from './pages/access';
import { RoleCoveragePage } from './pages/role-coverage';
import { RolesSidePage } from './pages/roles-side';
import { ComparePage } from './pages/compare';
import { CoveragePage } from './pages/coverage';
import { RulesPage } from './pages/rules';
import { HostsPage } from './pages/hosts';
import { JournalPage } from './pages/journal';
import { MissionsPage } from './pages/missions';
import { ReviewPage } from './pages/review';
import { ChecksPage } from './pages/checks';
import { RunsPage } from './pages/runs';
import { TestRunsPage } from './pages/test-runs';
import { AnalyzePage } from './pages/analyze';
import { WorkflowsPage } from './pages/workflows';
import { TestCardPage } from './pages/test-card';
import { TestCardsPage } from './pages/test-cards';
import { TestCasesPage } from './pages/test-cases';
import { RetestPage } from './pages/retest';
import { TestNextPage } from './pages/test-next';
import { DecoderPage } from './pages/decoder';
import { JsFilesPage } from './pages/js-files';
import { ReadersPage } from './pages/readers';
import { CallbacksPage } from './pages/callbacks';
import { ReturnedPage } from './pages/returned';
import { HelpPage } from './pages/help';
import { LeadsPage } from './pages/leads';
import { ReportPage } from './pages/report';
import { NotificationsPage } from './pages/notifications';
import { SettingsPage } from './pages/settings';
import { AiOps } from './pages/ai-ops';
import { ApiMap } from './pages/api-map';
import { AuditPage } from './pages/audit';
import { Findings } from './pages/findings';
import { CaseFilePage } from './pages/case-file';
import { Relations } from './pages/relations';
import { Surface } from './pages/surface';
import { Endpoints } from './pages/endpoints';
import { ImportPage } from './pages/import';
import { OperationDetail, OperationsList } from './pages/operations';
import { Overview } from './pages/overview';
import { ScopePage } from './pages/scope';
import { DiscoveryPage } from './pages/discovery';
import { TrackingPage } from './pages/tracking';
import { GoalsPage } from './pages/goals';
import { ContractPage } from './pages/contract';
import { ScorecardPage } from './pages/scorecard';
import { Traffic } from './pages/traffic';
import { ChangesPage } from './pages/changes';
import { ProgramsPage } from './pages/programs';
import { Welcome } from './pages/welcome';

export function App() {
  return (
    <BrowserRouter>
      <AuthGate>
      <Routes>
        <Route path="/" element={<Welcome />} />
        <Route path="/new" element={<Welcome forceNew />} />
        <Route path="/programs" element={<ProgramsPage />} />
        <Route path="/p/:programId" element={<Layout />}>
          <Route index element={<Navigate to="overview" replace />} />
          <Route path="overview" element={<Overview />} />
          <Route path="traffic" element={<Traffic />} />
          <Route path="endpoints" element={<Endpoints />} />
          <Route path="endpoints/:endpointId" element={<CaseFilePage />} />
          <Route path="flow" element={<ApiMap layout="flow" />} />
          <Route path="surface" element={<Surface />} />
          <Route path="timeline" element={<Moved to="access" view="timeline" />} />
          <Route path="treemap" element={<Moved to="surface" />} />
          <Route path="hosts" element={<HostsPage />} />
          <Route path="relations" element={<Relations />} />
          <Route path="map" element={<ApiMap />} />
          <Route path="investigate" element={<Moved to="map" />} />
          <Route path="review" element={<ReviewPage />} />
          <Route path="checks" element={<ChecksPage />} />
          <Route path="runs" element={<RunsPage />} />
          <Route path="test-runs" element={<TestRunsPage />} />
          <Route path="test-cases" element={<TestCasesPage />} />
          <Route path="cards" element={<TestCardsPage />} />
          <Route path="workflows" element={<WorkflowsPage />} />
          <Route path="analyze/:endpointId" element={<AnalyzePage />} />
          <Route path="card/:caseId" element={<TestCardPage />} />
          <Route path="retest" element={<RetestPage />} />
          <Route path="test-next" element={<TestNextPage />} />
          <Route path="changes" element={<ChangesPage />} />
          <Route path="decoder" element={<DecoderPage />} />
          <Route path="js" element={<JsFilesPage />} />
          <Route path="returned" element={<ReturnedPage />} />
          <Route path="callbacks" element={<CallbacksPage />} />
          <Route path="access" element={<AccessPage />} />
          <Route path="roles" element={<RolesSidePage />} />
          <Route path="role-coverage" element={<RoleCoveragePage />} />
          <Route path="compare" element={<ComparePage />} />
          <Route path="rules" element={<RulesPage />} />
          <Route path="ai" element={<AiOps />} />
          <Route path="findings" element={<Findings />} />
          <Route path="leads" element={<LeadsPage />} />
          <Route path="coverage" element={<CoveragePage />} />
          <Route path="report" element={<ReportPage />} />
          <Route path="scorecard" element={<ScorecardPage />} />
          <Route path="missions" element={<MissionsPage />} />
          <Route path="journal" element={<JournalPage />} />
          <Route path="operations" element={<OperationsList />} />
          <Route path="operations/:operationId" element={<OperationDetail />} />
          <Route path="import" element={<ImportPage />} />
          <Route path="scope" element={<ScopePage />} />
          <Route path="discovery" element={<DiscoveryPage />} />
          <Route path="tracking" element={<TrackingPage />} />
          <Route path="goals" element={<GoalsPage />} />
          <Route path="contract" element={<ContractPage />} />
          <Route path="bounties" element={<Moved to="tracking" />} />
          <Route path="audit" element={<AuditPage />} />
          <Route path="notifications" element={<NotificationsPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="readers" element={<ReadersPage />} />
          <Route path="help" element={<HelpPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </AuthGate>
    </BrowserRouter>
  );
}

/** A page that became part of another: old links and bookmarks land in its new place, the address's query kept. */
function Moved({ to, view }: { to: string; view?: string }) {
  const { search } = useLocation();
  const q = new URLSearchParams(search);
  if (view) q.set('view', view);
  const s = q.toString();
  return <Navigate to={`../${to}${s ? `?${s}` : ''}`} relative="path" replace />;
}
