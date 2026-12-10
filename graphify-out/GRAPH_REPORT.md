# Graph Report - src  (2026-12-09)

## Corpus Check
- 190 files · ~113,279 words
- Verdict: corpus is large enough that graph structure adds value.

## Summary
- 907 nodes · 2708 edges · 48 communities (34 shown, 14 thin omitted)
- Extraction: 99% EXTRACTED · 1% INFERRED · 0% AMBIGUOUS · INFERRED: 26 edges (avg confidence: 0.85)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Application Screens and UI
- TypeScript Type Contracts
- Guardian and Enrollment Forms
- Reports and Analytics UI
- Authorization and Payment Contracts
- Enrollment Payment Models
- Debtor Dashboard and Charts
- Application Auth Routing
- UI Icons and User Roles
- Guardian Data and Alerts
- PDF Reporting
- Guardian Context and Hooks
- Receipts and Payment Details
- Authentication Audit Events
- Email and Document Generation
- Authentication Forms
- Enrollment Receipt Documents
- PDF Generation and Repactation
- Guardian Login and Student Forms
- Application Logging
- Header and User Navigation
- Auth State and Password Reset
- Payment Agreement Documents
- Enrollment and Guardian Completion
- Enrollment Document Planning
- Main Layout Navigation
- Enrollment Data Access
- Assisted Enrollment Economics
- Enrollment Book Export
- Contract HTML Templates
- Idle Session Management
- React Error Boundary
- Guardian Dashboard Redirect
- Express Type Shims
- Help and Wiki Pages
- Status Badge Colors
- Raw Asset Type Declarations
- Vite Environment Types
- Fee Calculations
- Lazy Import Recovery

## God Nodes (most connected - your core abstractions)
1. `Card()` - 76 edges
2. `CardContent()` - 59 edges
3. `CardHeader()` - 58 edges
4. `Button()` - 55 edges
5. `useAuth()` - 54 edges
6. `supabase` - 39 edges
7. `App()` - 35 edges
8. `LogCode` - 28 edges
9. `useDocumentGeneration()` - 24 edges
10. `MatriculaWizard()` - 22 edges

## Surprising Connections (you probably didn't know these)
- `GuardianContextValue` --references--> `GuardianBootstrapData`  [EXTRACTED]
  contexts/GuardianContext.tsx → services/guardianBootstrap.ts
- `RootRedirect()` --calls--> `isGuardianRole()`  [EXTRACTED]
  App.jsx → constants/roles.ts
- `RootRedirect()` --calls--> `useAuth()`  [EXTRACTED]
  App.jsx → contexts/AuthContext.tsx
- `App()` --calls--> `ProtectedRoute()`  [EXTRACTED]
  App.jsx → components/auth/ProtectedRoute.tsx
- `App()` --calls--> `MainLayout()`  [EXTRACTED]
  App.jsx → components/layouts/MainLayout.tsx

## Import Cycles
- 2-file cycle: `components/guardians/GuardianDetailsModal.jsx -> components/students/StudentDetailsModal.jsx -> components/guardians/GuardianDetailsModal.jsx`

## Communities (48 total, 14 thin omitted)

### Community 0 - "Application Screens and UI"
Cohesion: 0.08
Nodes (58): GuardiansPage(), GuardiansTable, SearchBar(), BoxArrowInUpRight(), ChequeDataModal(), ChequesDataModal(), EnrollmentDashboard(), FinalizeEnrollmentModal() (+50 more)

### Community 1 - "TypeScript Type Contracts"
Cohesion: 0.06
Nodes (44): AlertBanner(), AlertBannerProps, AlertVariant, variantStyles, EnrollmentStatusCard(), EnrollmentStatusCardProps, FeeSummary(), FeeSummaryProps (+36 more)

### Community 2 - "Guardian and Enrollment Forms"
Cohesion: 0.06
Nodes (57): GuardianDetailsModal(), GuardianFormModal(), initialDefaultValues, StudentMultiSelect(), defaultValues, RegisterPaymentModal(), getRunDigitsAndK(), normalizeText() (+49 more)

### Community 3 - "Reports and Analytics UI"
Cohesion: 0.06
Nodes (41): PaymentsTable, ranges, CustomTooltip(), PaymentMethodsChart, CustomTooltip(), PaymentsOverview, COLORS, CustomTooltip() (+33 more)

### Community 4 - "Authorization and Payment Contracts"
Cohesion: 0.08
Nodes (25): PaymentActionsComponent(), PaymentRegistrationModal(), PermissionGuard(), AuthContext, PermissionHookReturn, PermissionMethods, useHasPermission(), usePermissions() (+17 more)

### Community 5 - "Enrollment Payment Models"
Cohesion: 0.07
Nodes (34): addMonthsUTC(), _attemptedAutoCreate, _attemptedManualCreate, AutoCreateStudentFromIntakeResult, AutoDocContext, buildEnrollmentPaymentPlan(), BuildPaymentPlanOptions, ChequeSaveInput (+26 more)

### Community 6 - "Debtor Dashboard and Charts"
Cohesion: 0.19
Nodes (22): Dashboard(), DashboardActions(), DebtorsTable(), COLORS, CustomTooltip(), DebtDistributionChart(), RANGES, CustomTooltip() (+14 more)

### Community 7 - "Application Auth Routing"
Cohesion: 0.12
Nodes (25): App(), AssistantPage, Dashboard, GuardianEnrollmentPage, GuardianIntakePage, GuardianPortalPage, GuardiansPage, GuardianWelcomePage (+17 more)

### Community 8 - "UI Icons and User Roles"
Cohesion: 0.11
Nodes (19): ArrowsRepeat(), ChartPie(), ChatDots(), ClipboardCheck(), GraduationCap(), Guardian(), House(), Money() (+11 more)

### Community 9 - "Guardian Data and Alerts"
Cohesion: 0.17
Nodes (25): computeGuardianAlerts(), CURRENT_YEAR, fetchEnrollmentDocuments(), fetchEnrollmentStudentIds(), fetchGuardianBootstrap(), fetchGuardianBootstrapForStaff(), fetchGuardianEnrollment(), fetchGuardianFees() (+17 more)

### Community 10 - "PDF Reporting"
Cohesion: 0.15
Nodes (12): PDFReport, buildReadableFilters(), buildReportTitle(), calculateSummaryData(), formatDataForExport(), triggerDownload(), useReportExport(), formatRutFicon() (+4 more)

### Community 11 - "Guardian Context and Hooks"
Cohesion: 0.16
Nodes (18): GuardianCompletionNotice(), GuardianCompletionNoticeProps, defaultContext, GuardianContext, GuardianContextValue, GuardianProviderProps, useGuardianData(), ALLOWED_ROUTES (+10 more)

### Community 12 - "Receipts and Payment Details"
Cohesion: 0.15
Nodes (18): DetailItem(), fetchPreferredGuardian(), getStudentDisplayName(), normalizeGuardianRole(), PaymentDetailsModal(), RECEIPT_GUARDIAN_ROLE_PRIORITY, safeYearFromDate(), selectReceiptGuardian() (+10 more)

### Community 13 - "Authentication Audit Events"
Cohesion: 0.09
Nodes (22): LogCode, AUTH_LOGIN_FAILED, AUTH_LOGIN_SUCCESS, AUTH_LOGOUT_FAILED, AUTH_LOGOUT_SUCCESS, AUTH_PASSWORD_RESET_FAILED, AUTH_PASSWORD_RESET_REQUEST, AUTH_PASSWORD_RESET_SUCCESS (+14 more)

### Community 14 - "Email and Document Generation"
Cohesion: 0.18
Nodes (19): useDocumentGeneration(), blobToBase64(), EmailAttachment, SendEmailPayload, sendEmailViaFunction(), assignEnrollmentFolio(), createPrestacionDocument(), ensureEnrollmentDocuments() (+11 more)

### Community 15 - "Authentication Forms"
Cohesion: 0.17
Nodes (10): GoogleAuthButton(), GoogleAuthButtonProps, ProtectedRoute(), useAuth(), ForgotPasswordForm, ForgotPasswordPage(), LoginForm, LoginPage() (+2 more)

### Community 16 - "Enrollment Receipt Documents"
Cohesion: 0.15
Nodes (13): SCHOOL_INFO, AutorizacionParams, buildAutorizacionPayload(), DescuentoInfo, generateAutorizacionHTML(), buildEnrollmentFolio(), buildEnrollmentReceiptHtml(), EnrollmentReceiptData (+5 more)

### Community 17 - "PDF Generation and Repactation"
Cohesion: 0.18
Nodes (16): HtmlIframePreview(), RepactacionWizard(), isStaffProfile(), buildRepactacionPayload(), createRepactacionPagareDocument(), fetchGuardianDebtDetailed(), renderRepactacionPagare(), buildRemotePayload() (+8 more)

### Community 18 - "Guardian Login and Student Forms"
Cohesion: 0.18
Nodes (13): GuardianMultiSelect(), getFreshDefaultValues(), StudentFormModal(), signInWithGoogleProvider(), clearInvalidSession(), googleClientId, handleSupabaseError(), signInWithGoogle() (+5 more)

### Community 19 - "Application Logging"
Cohesion: 0.24
Nodes (3): logger, Logger, LogEntry

### Community 20 - "Header and User Navigation"
Cohesion: 0.24
Nodes (8): Header(), getInitials(), stringToColor(), UserAvatar(), UserMenu(), userNavigation, YearSelector(), useSignOut()

### Community 21 - "Auth State and Password Reset"
Cohesion: 0.21
Nodes (8): initialAuthState, GuardianAcceptInvitePage(), useQuery(), ResetPasswordForm, ResetPasswordPage(), AuthContextType, AuthState, User

### Community 22 - "Payment Agreement Documents"
Cohesion: 0.21
Nodes (8): buildPagareDeudaPayload(), buildPagarePayload(), buildPrestacionPayload(), buildStudentsList(), escapeHtml(), numberToWordsEs(), toWordsUnder1000(), toWordsUnder100()

### Community 23 - "Enrollment and Guardian Completion"
Cohesion: 0.33
Nodes (10): CLP_FORMATTER, getNumericYear(), GuardianEnrollmentPage(), inferFeeYear(), statusBadge(), STEP_LABELS, sendGuardianCompletionEmail(), finalizeEnrollmentConfirm() (+2 more)

### Community 24 - "Enrollment Document Planning"
Cohesion: 0.22
Nodes (6): AutoDocInput, AutoDocPlan, computeEnrollmentDocumentPlan(), PrestacionAnnex, StudentRecord, Scenario

### Community 25 - "Main Layout Navigation"
Cohesion: 0.33
Nodes (6): MainLayout(), Sidebar(), Breadcrumbs(), routeLabels, MobileMenu(), isGuardianRole()

### Community 26 - "Enrollment Data Access"
Cohesion: 0.38
Nodes (8): useEnrollmentData(), useCursosQuery(), addStudentToEnrollment(), fetchCurrentGuardian(), getGuardianOutstandingDebt(), getOrCreateEnrollment(), hasSignedRegularization(), listEnrollmentStudents()

### Community 27 - "Assisted Enrollment Economics"
Cohesion: 0.39
Nodes (5): useAssistedMode(), useEconomicData(), getChequesForEnrollment(), updateEnrollmentMeta(), buildEconomicPatch()

### Community 28 - "Enrollment Book Export"
Cohesion: 0.32
Nodes (5): handleGenerateReport(), exportToExcel(), generateAndExportLibroMatricula(), generateLibroMatriculaReport(), LibroMatriculaRow

### Community 30 - "Idle Session Management"
Cohesion: 0.48
Nodes (5): createTabId(), DEFAULT_ACTIVITY_EVENTS, now(), useIdleSessionTimeout(), UseIdleSessionTimeoutOptions

### Community 32 - "Guardian Dashboard Redirect"
Cohesion: 0.40
Nodes (3): authRef, mockNavigate, useGuardianDashboardRedirect()

### Community 33 - "Express Type Shims"
Cohesion: 0.33
Nodes (5): express, NextFunction, Request, Response, *.jsx

### Community 34 - "Help and Wiki Pages"
Cohesion: 0.50
Nodes (4): BUSINESS_CASES, HelpPage(), WIKI_SECTIONS, WikiSectionButton()

### Community 35 - "Status Badge Colors"
Cohesion: 0.67
Nodes (3): getStatusColor(), STATUS_COLORS, statusBadgeClass()

## Knowledge Gaps
- **21 isolated node(s):** `AUTH_SIGNUP_SUCCESS`, `AUTH_SIGNUP_FAILED`, `AUTH_LOGIN_SUCCESS`, `AUTH_LOGIN_FAILED`, `AUTH_LOGOUT_SUCCESS` (+16 more)
  These have ≤1 connection - possible missing edges. (Counts symbols only; 267 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **14 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `LogCode` connect `Authentication Audit Events` to `Application Logging`, `Auth State and Password Reset`?**
  _High betweenness centrality (0.046) - this node is a cross-community bridge._
- **What connects `AUTH_SIGNUP_SUCCESS`, `AUTH_SIGNUP_FAILED`, `AUTH_LOGIN_SUCCESS` to the rest of the system?**
  _21 weakly-connected nodes found - possible missing edges._
- **Should `Application Screens and UI` be split into smaller, more focused modules?**
  _Cohesion score 0.07840083073727934 - nodes in this community are weakly interconnected._
- **Why does `supabase` connect `Guardian Login and Student Forms` to `Application Screens and UI`, `TypeScript Type Contracts`, `Guardian and Enrollment Forms`, `Reports and Analytics UI`, `Enrollment Payment Models`, `Debtor Dashboard and Charts`, `Guardian Data and Alerts`, `PDF Reporting`, `Receipts and Payment Details`, `Email and Document Generation`, `PDF Generation and Repactation`, `Application Logging`, `Header and User Navigation`, `Auth State and Password Reset`, `Enrollment Data Access`, `Assisted Enrollment Economics`, `Enrollment Book Export`?**
  _High betweenness centrality (0.036) - this node is a cross-community bridge._
- **Should `TypeScript Type Contracts` be split into smaller, more focused modules?**
  _Cohesion score 0.05555555555555555 - nodes in this community are weakly interconnected._
- **Why does `useAuth()` connect `Authentication Forms` to `Application Screens and UI`, `Guardian Dashboard Redirect`, `Guardian and Enrollment Forms`, `Debtor Dashboard and Charts`, `Application Auth Routing`, `UI Icons and User Roles`, `Guardian Context and Hooks`, `PDF Generation and Repactation`, `Application Logging`, `Header and User Navigation`, `Auth State and Password Reset`, `Main Layout Navigation`?**
  _High betweenness centrality (0.029) - this node is a cross-community bridge._
- **Should `Guardian and Enrollment Forms` be split into smaller, more focused modules?**
  _Cohesion score 0.061815336463223784 - nodes in this community are weakly interconnected._