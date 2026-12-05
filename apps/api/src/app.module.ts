import { AutomationController } from './automation/automation.controller';
import { TeamController } from './team/team.controller';
import { TeamFolderService } from './team/team.service';
import { type DynamicModule, Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { AiController } from './ai/ai.controller';
import { AiService } from './ai/ai.service';
import { HypothesesService } from './ai/hypotheses.service';
import { ClaudeCodeClient } from './ai/claude-code.client';
import { OllamaClient } from './ai/ollama.client';
import { ModelRouter } from './ai/model-router';
import { CloudModelsController } from './ai/cloud/cloud.controller';
import { CloudModelsService } from './ai/cloud/cloud.service';
import { RequestAdviceService } from './ai/request-advice.service';
import { ScopeDraftService } from './ai/scope-draft.service';
import { CoverageController } from './coverage/coverage.controller';
import { CoverageService } from './coverage/coverage.service';
import { GoalsController, GoalsService } from './goals/goals.controller';
import { ContractController, ContractService } from './contract/contract.controller';
import { InsightsController, InsightsService } from './stats/insights.controller';
import { BackupController } from './backup/backup.controller';
import { BackupService } from './backup/backup.service';
import { FindingsController } from './findings/findings.controller';
import { FindingsService } from './findings/findings.service';
import { IdentitiesService } from './insight/identities.service';
import { InsightController } from './insight/insight.controller';
import { DecodeController, DecodeService } from './decode/decode.controller';
import { JsController, JsService } from './js/js.controller';
import { ReadersController, ReadersService } from './readers/readers.controller';
import { OastController, OastService } from './oast/oast.controller';
import { OpenInController, OpenInService, OutboxStore } from './open-in/open-in';
import { SessionValuesController, SessionValuesStore } from './open-in/session-values';
import { TestAccountsController, TestAccountsStore } from './open-in/test-accounts';
import { BountyController, BountyService } from './findings/bounty';
import { InsightService } from './insight/insight.service';
import { LabsController } from './labs/labs.controller';
import { LabsService } from './labs/labs.service';
import { RulesController } from './rules/rules.controller';
import { RulesService } from './rules/rules.service';
import { IngestController } from './ingest/ingest.controller';
import { IngestService } from './ingest/ingest.service';
import { ReportController } from './report/report.controller';
import { ReportService } from './report/report.service';
import { ReleaseGateController, TestRunsController, TestRunsService } from './report/test-runs';
import { TestCasesController, TestCasesService } from './qa/test-cases';
import { TodayController, TodayService } from './qa/today';
import { RoleCoverageController, RoleCoverageService } from './qa/role-coverage';
import { InvestigateController, InvestigateService } from './insight/investigate';
import { ChecksController } from './checks/checks.controller';
import { ChecksService } from './checks/checks.service';
import { RunsService } from './checks/runs.service';
import { LeadsController } from './leads/leads.controller';
import { LeadsService } from './leads/leads.service';
import { InboxController } from './inbox/inbox.controller';
import { InboxService } from './inbox/inbox.service';
import { AuditController } from './audit/audit.controller';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { AuditService } from './audit/audit.service';
import { CaidoClient } from './caido/caido.client';
import { CaidoController } from './caido/caido.controller';
import { CaidoService } from './caido/caido.service';
import { ZapClient } from './zap/zap.client';
import { ZapController } from './zap/zap.controller';
import { ZapService } from './zap/zap.service';
import { redactorProvider } from './common/redactor.provider';
import { APP_CONFIG, type AppConfig } from './config';
import { EventsController } from './events/events.controller';
import { EventsService } from './events/events.service';
import { GraphController } from './graph/graph.controller';
import { GraphService } from './graph/graph.service';
import { HealthController } from './health/health.controller';
import { ScoringController } from './scoring/scoring.controller';
import { StatsController } from './stats/stats.controller';
import { VitalsController } from './stats/vitals.controller';
import { ImportsController } from './imports/imports.controller';
import { ImportsService } from './imports/imports.service';
import { InventoryController } from './inventory/inventory.controller';
import { SurfaceDiffController } from './inventory/surface-diff.controller';
import { OperationsController } from './operations/operations.controller';
import { OperationsService } from './operations/operations.service';
import { NotificationsController } from './notifications/notifications.controller';
import { NotificationsService } from './notifications/notifications.service';
import { PrismaService } from './prisma/prisma.service';
import { SystemController } from './system/system.controller';
import { ProgramsController } from './programs/programs.controller';
import { ProgramsService } from './programs/programs.service';

@Module({})
export class AppModule {
  static forRoot(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        MulterModule.register({
          storage: memoryStorage(),
          limits: { fileSize: config.maxUploadBytes, files: 1, fields: 5 },
        }),
      ],
      controllers: [
        HealthController, ProgramsController, ImportsController, InventoryController,
        AuditController, EventsController, StatsController, VitalsController, GraphController, AiController, ScoringController, CaidoController, ZapController, SurfaceDiffController, OperationsController,
        NotificationsController, SystemController, AuthController, InboxController, LeadsController, ChecksController, CoverageController, ReportController, TestRunsController, ReleaseGateController, TestCasesController, TodayController, RoleCoverageController, CloudModelsController, InvestigateController,
        InsightController, DecodeController, JsController, ReadersController, OastController, OpenInController, TestAccountsController, SessionValuesController, BountyController, FindingsController, BackupController, TeamController, AutomationController, LabsController, RulesController, IngestController, GoalsController, ContractController, InsightsController,
      ],
      providers: [
        { provide: APP_CONFIG, useValue: config },
        PrismaService,
        LeadsService,
        ChecksService,
        RunsService,
        CoverageService,
        GoalsService,
        ContractService,
        InsightsService,
        ReportService,
        TestRunsService,
        TestCasesService,
        TodayService,
        RoleCoverageService,
        InvestigateService,
        IdentitiesService,
        InsightService,
        DecodeService,
        JsService,
        ReadersService,
        OastService,
        OpenInService,
        TestAccountsStore,
        SessionValuesStore,
        BountyService,
        OutboxStore,
        FindingsService,
        TeamFolderService,
        BackupService,
        LabsService,
        RulesService,
        IngestService,
        AuditService,
        EventsService,
        GraphService,
        OllamaClient,
        ModelRouter,
        CloudModelsService,
        ScopeDraftService,
        RequestAdviceService,
        ClaudeCodeClient,
        InboxService,
        AiService,
        HypothesesService,
        CaidoClient,
        CaidoService,
        ZapClient,
        ZapService,
        OperationsService,
        NotificationsService,
        AuthService,
        ProgramsService,
        ImportsService,
        redactorProvider,
      ],
    };
  }
}
