import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, HostListener, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { Member } from '../../core/models/member';
import { Person } from '../../core/models/person';
import { Campus, Church } from '../../core/models/tenant';
import { ConfigurationService } from '../../core/services/configuration.service';
import { MemberService } from '../../core/services/member.service';
import {
  Page,
  PastoralCase,
  PastoralDashboard,
  PastoralNotification,
  PastoralPrayerRequest,
  PastoralService,
  PastoralTask,
} from '../../core/services/pastoral.service';
import { PersonService } from '../../core/services/person.service';
import { TenantService } from '../../core/services/tenant.service';

type PastoralTab = 'dashboard' | 'cases' | 'prayers' | 'tasks' | 'workflow';

interface FilterOption {
  value: string;
  label: string;
  count: number;
}

interface CaseFormState {
  title: string;
  church_id: string;
  campus_id: string;
  subjectType: 'member' | 'person';
  subject_id: string;
  category: string;
  sensitivity: string;
}

interface PrayerFormState {
  church_id: string;
  content: string;
  is_anonymous: boolean;
  subjectType: 'member' | 'person';
  subject_id: string;
}

@Component({
  selector: 'app-pastoral',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './pastoral.component.html',
})
export class PastoralComponent implements OnInit {
  readonly todayLabel = new Intl.DateTimeFormat('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date());

  permissions: string[] = [];
  tab: PastoralTab = 'dashboard';
  loading = false;
  saving = false;
  errorMessage = '';
  successMessage = '';

  dashboard: PastoralDashboard | null = null;
  casePage: Page<PastoralCase> | null = null;
  recentCases: PastoralCase[] = [];
  prayers: PastoralPrayerRequest[] = [];
  tasks: PastoralTask[] = [];
  dashboardTasks: PastoralTask[] = [];
  notifications: PastoralNotification[] = [];
  workflow: Record<string, unknown> | null = null;

  showCaseForm = false;
  showPrayerForm = false;
  showPrayerStatusModal = false;
  showPrayerShareModal = false;
  showTaskCompletionModal = false;
  showNotificationsModal = false;

  caseForm: CaseFormState = {
    title: '',
    church_id: '',
    campus_id: '',
    subjectType: 'member',
    subject_id: '',
    category: '',
    sensitivity: 'STANDARD',
  };
  prayerForm: PrayerFormState = {
    church_id: '',
    content: '',
    is_anonymous: false,
    subjectType: 'member',
    subject_id: '',
  };
  caseDuplicates: Array<{ id: string; title: string; status: string; church_name: string }> = [];
  pendingCasePayload: Record<string, unknown> | null = null;

  prayerStatusTarget: PastoralPrayerRequest | null = null;
  prayerStatusValue = 'NEW';
  prayerStatusReason = '';
  prayerShareTarget: PastoralPrayerRequest | null = null;
  prayerShareUserId: number | null = null;

  taskCompletionTarget: PastoralTask | null = null;
  taskCompletionReason = '';

  caseSearch = '';
  caseStatusFilter = '';
  prayerSearch = '';
  prayerStatusFilter = '';
  taskSearch = '';
  taskStatusFilter = '';

  churches: Church[] = [];
  campuses: Campus[] = [];
  members: Member[] = [];
  persons: Person[] = [];

  workflowStatuses = '[]';
  workflowTransitions = '';
  workflowInteractionKinds = '[]';
  workflowStatusPreview: Array<{ code: string; label: string }> = [];
  workflowInteractionPreview: Array<{ code: string; label: string }> = [];
  retentionDays: number | null = null;
  archiveAfterDays: number | null = null;
  unassignedAlertAfterDays: number | null = null;
  blockCloseWithOpenItems = true;

  reportFrom = '';
  reportTo = '';

  private readonly dateFormatter = new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  private readonly shortDateFormatter = new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'short',
  });
  private readonly dateTimeFormatter = new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  private readonly statusLabels: Record<string, string> = {
    OPEN: 'Ouvert',
    IN_PROGRESS: 'En cours',
    WAITING: 'En attente',
    CLOSED: 'Clôturé',
    ARCHIVED: 'Archivé',
    NEW: 'Nouvelle',
    ANSWERED: 'Exaucée',
    DONE: 'Terminée',
    CANCELLED: 'Annulée',
    PLANNED: 'Planifiée',
    CONFIRMED: 'Confirmée',
    RESCHEDULED: 'Reportée',
    COMPLETED: 'Réalisée',
    MISSED: 'Manquée',
    LOW: 'Faible',
    NORMAL: 'Normale',
    HIGH: 'Élevée',
    URGENT: 'Urgente',
    STANDARD: 'Standard',
    SENSITIVE: 'Sensible',
    HIGHLY_SENSITIVE: 'Très sensible',
    PRIVATE: 'Privée',
    CASE_TEAM: 'Équipe du dossier',
    RESTRICTED: 'Restreinte',
  };

  constructor(
    private pastoral: PastoralService,
    private configuration: ConfigurationService,
    private tenantService: TenantService,
    private memberService: MemberService,
    private personService: PersonService,
  ) {}

  ngOnInit(): void {
    this.loading = true;
    this.configuration.getAccess().subscribe({
      next: (access) => {
        this.permissions = access.permission_codes;
        this.tab = this.visibleTabs[0]?.id ?? 'dashboard';
        this.tenantService.churchContext().subscribe({
          next: (context) => {
            this.churches = context.churches || [];
            this.campuses = context.campuses || [];
            if (!this.churches.length && (this.can('pastoral.case.create') || this.can('pastoral.prayer.create'))) {
              this.errorMessage = 'Aucune église disponible. Vérifiez votre organisation active.';
            }
          },
          error: (error: HttpErrorResponse) => {
            this.errorMessage = this.describeError(error);
          },
        });
        if (this.can('pastoral.case.create') || this.can('pastoral.prayer.create')) {
          this.memberService.getMembers().subscribe({
            next: (members) => {
              this.members = members || [];
            },
            error: () => {
              this.members = [];
            },
          });
          this.personService.listPersons().subscribe({
            next: (persons) => {
              this.persons = persons || [];
            },
            error: () => {
              this.persons = [];
            },
          });
        }
        this.loading = false;
        this.loadNotifications();
        this.loadActiveTab();
      },
      error: (error: HttpErrorResponse) => {
        this.loading = false;
        this.errorMessage = this.describeError(error);
      },
    });
  }

  @HostListener('document:keydown.escape')
  closeOverlays(): void {
    this.showCaseForm = false;
    this.showPrayerForm = false;
    this.showPrayerStatusModal = false;
    this.showPrayerShareModal = false;
    this.showTaskCompletionModal = false;
    this.showNotificationsModal = false;
    this.caseDuplicates = [];
    this.pendingCasePayload = null;
  }

  can(permission: string): boolean {
    return this.permissions.includes(permission);
  }

  hasTaskAccess(): boolean {
    return this.can('pastoral.task.read') || this.can('pastoral.task.create') || this.can('pastoral.task.manage');
  }

  hasCaseFilters(): boolean {
    return Boolean(this.caseSearch.trim() || this.caseStatusFilter);
  }

  hasPrayerFilters(): boolean {
    return Boolean(this.prayerSearch.trim() || this.prayerStatusFilter);
  }

  hasTaskFilters(): boolean {
    return Boolean(this.taskSearch.trim() || this.taskStatusFilter);
  }

  get visibleTabs(): Array<{ id: PastoralTab; label: string; icon: string }> {
    const tabs: Array<{ id: PastoralTab; label: string; icon: string }> = [];
    if (this.can('pastoral.report.read')) {
      tabs.push({ id: 'dashboard', label: 'Vue d’ensemble', icon: 'grid' });
    }
    if (this.can('pastoral.case.read') || this.can('pastoral.case.create')) {
      tabs.push({ id: 'cases', label: 'Dossiers', icon: 'file' });
    }
    if (this.can('pastoral.prayer.read') || this.can('pastoral.prayer.create')) {
      tabs.push({ id: 'prayers', label: 'Demandes de prière', icon: 'heart' });
    }
    if (this.hasTaskAccess()) {
      tabs.push({ id: 'tasks', label: 'Mes tâches', icon: 'check-square' });
    }
    if (this.can('pastoral.workflow.read') || this.can('pastoral.workflow.manage')) {
      tabs.push({ id: 'workflow', label: 'Workflow & conservation', icon: 'shield' });
    }
    return tabs;
  }

  tabBadge(tab: PastoralTab): number | null {
    let count = 0;
    switch (tab) {
      case 'dashboard':
        count = this.dashboard?.open_cases ?? 0;
        break;
      case 'cases':
        count = this.casePage?.count ?? this.dashboard?.open_cases ?? 0;
        break;
      case 'prayers':
        count = this.prayers.length || this.dashboard?.prayer_requests_followed || 0;
        break;
      case 'tasks':
        count = this.tasks.length || this.dashboardTasks.length || 0;
        break;
      case 'workflow':
        count = 0;
        break;
    }
    return count > 0 ? count : null;
  }

  get unreadNotificationCount(): number {
    return this.notifications.filter((notification) => !notification.read_at).length;
  }

  get notificationsPreview(): PastoralNotification[] {
    return this.notifications.slice(0, 3);
  }

  get dashboardTotalCases(): number {
    return (this.dashboard?.cases_by_status ?? []).reduce((total, row) => total + row.total, 0);
  }

  get dashboardStatusRows(): Array<{ status: string; label: string; total: number; percent: number; tone: string }> {
    const order = ['OPEN', 'IN_PROGRESS', 'WAITING', 'CLOSED', 'ARCHIVED'];
    const rows = [...(this.dashboard?.cases_by_status ?? [])];
    const total = rows.reduce((sum, row) => sum + row.total, 0);
    rows.sort((a, b) => {
      const first = order.indexOf(a.status);
      const second = order.indexOf(b.status);
      return (first < 0 ? order.length : first) - (second < 0 ? order.length : second);
    });
    return rows.map((row) => ({
      ...row,
      label: this.statusLabel(row.status),
      tone: this.statusTone(row.status),
      percent: total > 0 ? Math.round((row.total / total) * 100) : 0,
    }));
  }

  get dashboardHeadline(): string {
    const summary = this.dashboard;
    if (!summary) {
      return 'Votre espace pastoral se prépare';
    }
    if (summary.unassigned_alerts > 0) {
      return 'Des dossiers attendent une présence';
    }
    if (summary.overdue_tasks > 0) {
      return 'Reprendre le fil, avec douceur';
    }
    if (summary.open_cases > 0) {
      return 'Chaque histoire mérite une attention';
    }
    return 'Un espace prêt à accueillir les premières histoires';
  }

  get dashboardSubtitle(): string {
    const summary = this.dashboard;
    if (!summary) {
      return 'Chargement des informations pastorales…';
    }
    const parts: string[] = [];
    if (summary.unassigned_alerts > 0) {
      parts.push(`${summary.unassigned_alerts} dossier${summary.unassigned_alerts > 1 ? 's' : ''} sans responsable depuis plusieurs jours`);
    }
    if (summary.overdue_tasks > 0) {
      parts.push(`${summary.overdue_tasks} action${summary.overdue_tasks > 1 ? 's' : ''} en retard`);
    }
    if (summary.waiting_cases > 0) {
      parts.push(`${summary.waiting_cases} dossier${summary.waiting_cases > 1 ? 's' : ''} en attente`);
    }
    if (!parts.length) {
      return 'Le suivi est à jour. Continuez à prendre soin des personnes qui vous sont confiées.';
    }
    return `${parts.join(' · ')}. Prenez le temps de prioriser sans rien laisser de côté.`;
  }

  get priorityTasks(): PastoralTask[] {
    return [...this.dashboardTasks]
      .filter((task) => task.status !== 'DONE' && task.status !== 'CANCELLED')
      .sort((first, second) => {
        if (!first.due_at) return 1;
        if (!second.due_at) return -1;
        return new Date(first.due_at).getTime() - new Date(second.due_at).getTime();
      })
      .slice(0, 4);
  }

  get caseResults(): PastoralCase[] {
    return this.casePage?.results ?? [];
  }

  get filteredCases(): PastoralCase[] {
    const query = this.caseSearch.trim().toLowerCase();
    return this.caseResults.filter((item) => {
      if (this.caseStatusFilter && item.status !== this.caseStatusFilter) {
        return false;
      }
      if (!query) {
        return true;
      }
      const haystack = [
        item.title,
        item.category,
        item.member_name,
        item.person_name,
        item.church_name,
        item.campus_name,
        item.assigned_to_name,
        this.statusLabel(item.status),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }

  get caseStatusFilters(): FilterOption[] {
    const counts = new Map<string, number>();
    for (const item of this.caseResults) {
      counts.set(item.status, (counts.get(item.status) ?? 0) + 1);
    }
    const known = ['OPEN', 'IN_PROGRESS', 'WAITING', 'CLOSED', 'ARCHIVED'];
    const extras = [...counts.keys()].filter((status) => !known.includes(status));
    return [...known, ...extras]
      .filter((status) => (counts.get(status) ?? 0) > 0)
      .map((status) => ({
        value: status,
        label: this.statusLabel(status),
        count: counts.get(status) ?? 0,
      }));
  }

  get filteredPrayers(): PastoralPrayerRequest[] {
    const query = this.prayerSearch.trim().toLowerCase();
    return this.prayers.filter((prayer) => {
      if (this.prayerStatusFilter && prayer.status !== this.prayerStatusFilter) {
        return false;
      }
      if (!query) {
        return true;
      }
      const haystack = [
        prayer.subject_name,
        prayer.church_name,
        prayer.content,
        this.prayerStatusLabel(prayer.status),
        prayer.is_anonymous ? 'anonyme' : '',
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }

  get prayerStatusFilters(): FilterOption[] {
    const counts = new Map<string, number>();
    for (const prayer of this.prayers) {
      counts.set(prayer.status, (counts.get(prayer.status) ?? 0) + 1);
    }
    return ['NEW', 'IN_PROGRESS', 'ANSWERED', 'CLOSED']
      .filter((status) => (counts.get(status) ?? 0) > 0)
      .map((status) => ({
        value: status,
        label: this.prayerStatusLabel(status),
        count: counts.get(status) ?? 0,
      }));
  }

  get prayerStatusOptions(): Array<{ value: string; label: string }> {
    return ['NEW', 'IN_PROGRESS', 'ANSWERED', 'CLOSED'].map((value) => ({
      value,
      label: this.prayerStatusLabel(value),
    }));
  }

  get filteredTasks(): PastoralTask[] {
    const query = this.taskSearch.trim().toLowerCase();
    return this.tasks.filter((task) => {
      if (this.taskStatusFilter && task.status !== this.taskStatusFilter) {
        return false;
      }
      if (!query) {
        return true;
      }
      const haystack = [
        task.title,
        task.description,
        task.assigned_to_name,
        this.taskStatusLabel(task.status),
        this.priorityLabel(task.priority),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });
  }

  get taskStatusFilters(): FilterOption[] {
    const counts = new Map<string, number>();
    for (const task of this.tasks) {
      counts.set(task.status, (counts.get(task.status) ?? 0) + 1);
    }
    return ['OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED']
      .filter((status) => (counts.get(status) ?? 0) > 0)
      .map((status) => ({
        value: status,
        label: this.taskStatusLabel(status),
        count: counts.get(status) ?? 0,
      }));
  }

  get taskStatusOptions(): Array<{ value: string; label: string }> {
    return ['OPEN', 'IN_PROGRESS', 'DONE', 'CANCELLED'].map((value) => ({
      value,
      label: this.taskStatusLabel(value),
    }));
  }

  get campusesForCase(): Campus[] {
    return this.caseForm.church_id
      ? this.campuses.filter((campus) => this.relationId(campus.church) === this.caseForm.church_id)
      : this.campuses;
  }

  get subjectOptions(): Array<Member | Person> {
    if (this.caseForm.subjectType === 'member') {
      return this.caseForm.church_id
        ? this.members.filter((member) => this.relationId(member.church) === this.caseForm.church_id)
        : this.members;
    }
    return this.persons;
  }

  get prayerSubjectOptions(): Array<Member | Person> {
    if (this.prayerForm.subjectType === 'member') {
      return this.prayerForm.church_id
        ? this.members.filter((member) => this.relationId(member.church) === this.prayerForm.church_id)
        : this.members;
    }
    return this.persons;
  }

  get caseFormReady(): boolean {
    return Boolean(
      this.caseForm.title.trim() &&
      this.caseForm.church_id &&
      this.caseForm.subject_id,
    );
  }

  get prayerFormReady(): boolean {
    return Boolean(
      this.prayerForm.church_id &&
      this.prayerForm.content.trim() &&
      (this.prayerForm.is_anonymous || this.prayerForm.subject_id),
    );
  }

  loadActiveTab(): void {
    this.loading = true;
    this.errorMessage = '';
    const handleError = (error: HttpErrorResponse) => {
      this.loading = false;
      this.errorMessage = this.describeError(error);
    };

    switch (this.tab) {
      case 'dashboard':
        this.pastoral.dashboard().subscribe({
          next: (result) => {
            this.dashboard = result;
            this.loading = false;
            this.loadDashboardContext();
          },
          error: handleError,
        });
        break;
      case 'cases':
        if (!this.can('pastoral.case.read')) {
          this.loading = false;
          return;
        }
        this.pastoral.cases().subscribe({
          next: (result) => {
            this.casePage = result;
            this.recentCases = result.results.slice(0, 5);
            this.loading = false;
          },
          error: handleError,
        });
        break;
      case 'prayers':
        if (!this.can('pastoral.prayer.read')) {
          this.loading = false;
          return;
        }
        this.pastoral.prayerRequests().subscribe({
          next: (result) => {
            this.prayers = result.results;
            this.loading = false;
          },
          error: handleError,
        });
        break;
      case 'tasks':
        this.pastoral.tasks().subscribe({
          next: (result) => {
            this.tasks = result;
            this.loading = false;
          },
          error: handleError,
        });
        break;
      case 'workflow':
        if (!this.can('pastoral.workflow.read') && !this.can('pastoral.workflow.manage')) {
          this.loading = false;
          return;
        }
        this.pastoral.workflow().subscribe({
          next: (result) => {
            this.setWorkflow(result);
            this.loading = false;
          },
          error: handleError,
        });
        break;
    }
  }

  refreshPage(): void {
    this.loadNotifications();
    this.loadActiveTab();
  }

  openTab(tab: PastoralTab): void {
    this.tab = tab;
    this.errorMessage = '';
    this.successMessage = '';
    this.loadActiveTab();
  }

  loadNotifications(): void {
    this.pastoral.notifications().subscribe({
      next: (items) => {
        this.notifications = items;
      },
      error: () => {
        // Notifications are optional and must never block the pastoral workspace.
      },
    });
  }

  markRead(notification: PastoralNotification): void {
    this.pastoral.markNotificationRead(notification.id).subscribe({
      next: () => {
        this.notifications = this.notifications.map((item) =>
          item.id === notification.id ? { ...item, read_at: new Date().toISOString() } : item,
        );
      },
      error: (error: HttpErrorResponse) => {
        this.errorMessage = this.describeError(error);
      },
    });
  }

  downloadReport(): void {
    this.pastoral.exportReport(this.reportFrom || undefined, this.reportTo || undefined).subscribe({
      next: (file) => {
        const url = URL.createObjectURL(file);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'rapport-pastoral.csv';
        link.click();
        URL.revokeObjectURL(url);
      },
      error: (error: HttpErrorResponse) => {
        this.errorMessage = this.describeError(error);
      },
    });
  }

  openCaseForm(): void {
    this.caseForm = this.emptyCaseForm();
    this.caseDuplicates = [];
    this.pendingCasePayload = null;
    this.showCaseForm = true;
  }

  closeCaseForm(): void {
    this.showCaseForm = false;
    this.caseDuplicates = [];
    this.pendingCasePayload = null;
    this.caseForm = this.emptyCaseForm();
  }

  onCaseChurchChange(): void {
    this.caseForm.campus_id = '';
    this.caseForm.subject_id = '';
  }

  onCaseSubjectTypeChange(): void {
    this.caseForm.subject_id = '';
  }

  createCase(): void {
    if (!this.caseFormReady) {
      this.errorMessage = 'Renseignez le titre, l’église et le sujet du dossier.';
      return;
    }
    if (this.caseDuplicates.length && this.pendingCasePayload) {
      this.submitCase(this.pendingCasePayload);
      return;
    }
    const subjectKey = this.caseForm.subjectType === 'member' ? 'member_id' : 'person_id';
    const payload: Record<string, unknown> = {
      title: this.caseForm.title.trim(),
      church_id: this.caseForm.church_id.trim(),
      sensitivity: this.caseForm.sensitivity,
      category: this.caseForm.category.trim(),
    };
    if (this.caseForm.campus_id) {
      payload['campus_id'] = this.caseForm.campus_id;
    }
    payload[subjectKey] = this.caseForm.subject_id.trim();

    this.saving = true;
    this.errorMessage = '';
    this.pastoral.potentialDuplicates({
      church_id: this.caseForm.church_id.trim(),
      campus_id: this.caseForm.campus_id || undefined,
      [subjectKey]: this.caseForm.subject_id.trim(),
    }).subscribe({
      next: (duplicates) => {
        this.caseDuplicates = duplicates;
        if (duplicates.length) {
          this.pendingCasePayload = payload;
          this.saving = false;
          return;
        }
        this.submitCase(payload);
      },
      error: (error: HttpErrorResponse) => {
        this.saving = false;
        this.errorMessage = this.describeError(error);
      },
    });
  }

  private submitCase(payload: Record<string, unknown>): void {
    this.saving = true;
    this.pastoral.createCase(payload).subscribe({
      next: () => {
        this.saving = false;
        this.showCaseForm = false;
        this.caseDuplicates = [];
        this.pendingCasePayload = null;
        this.caseForm = this.emptyCaseForm();
        this.successMessage = 'Le dossier a été créé.';
        this.loadCases();
      },
      error: (error: HttpErrorResponse) => {
        this.saving = false;
        this.errorMessage = this.describeError(error);
      },
    });
  }

  openPrayerForm(): void {
    this.prayerForm = this.emptyPrayerForm();
    this.showPrayerForm = true;
  }

  closePrayerForm(): void {
    this.showPrayerForm = false;
    this.prayerForm = this.emptyPrayerForm();
  }

  onPrayerChurchChange(): void {
    this.prayerForm.subject_id = '';
  }

  onPrayerSubjectTypeChange(): void {
    this.prayerForm.subject_id = '';
  }

  createPrayer(): void {
    if (!this.prayerFormReady) {
      this.errorMessage = 'Renseignez l’église, le contenu et le sujet de la demande.';
      return;
    }
    const payload: Record<string, unknown> = {
      church_id: this.prayerForm.church_id.trim(),
      content: this.prayerForm.content.trim(),
      is_anonymous: this.prayerForm.is_anonymous,
    };
    if (!this.prayerForm.is_anonymous) {
      payload[this.prayerForm.subjectType === 'member' ? 'member_id' : 'person_id'] = this.prayerForm.subject_id.trim();
    }
    this.saving = true;
    this.errorMessage = '';
    this.pastoral.createPrayerRequest(payload).subscribe({
      next: () => {
        this.saving = false;
        this.showPrayerForm = false;
        this.prayerForm = this.emptyPrayerForm();
        this.successMessage = 'La demande de prière a été enregistrée.';
        this.loadPrayers();
      },
      error: (error: HttpErrorResponse) => {
        this.saving = false;
        this.errorMessage = this.describeError(error);
      },
    });
  }

  openPrayerStatus(prayer: PastoralPrayerRequest): void {
    this.prayerStatusTarget = prayer;
    this.prayerStatusValue = prayer.status;
    this.prayerStatusReason = '';
    this.showPrayerStatusModal = true;
  }

  closePrayerStatus(): void {
    this.showPrayerStatusModal = false;
    this.prayerStatusTarget = null;
    this.prayerStatusReason = '';
  }

  submitPrayerStatus(): void {
    if (!this.prayerStatusTarget) {
      return;
    }
    const reason = this.prayerStatusReason.trim();
    if (!reason) {
      this.errorMessage = 'Le motif du changement de statut est obligatoire.';
      return;
    }
    this.saving = true;
    this.pastoral.updatePrayerRequest(this.prayerStatusTarget.id, {
      status: this.prayerStatusValue,
      reason,
    }).subscribe({
      next: (updated) => {
        this.saving = false;
        this.prayers = this.prayers.map((item) => (item.id === updated.id ? { ...item, status: updated.status } : item));
        this.showPrayerStatusModal = false;
        this.prayerStatusTarget = null;
        this.prayerStatusReason = '';
        this.successMessage = 'Le statut de la demande de prière a été mis à jour.';
      },
      error: (error: HttpErrorResponse) => {
        this.saving = false;
        this.errorMessage = this.describeError(error);
      },
    });
  }

  openPrayerShare(prayer: PastoralPrayerRequest): void {
    this.prayerShareTarget = prayer;
    this.prayerShareUserId = null;
    this.showPrayerShareModal = true;
  }

  closePrayerShare(): void {
    this.showPrayerShareModal = false;
    this.prayerShareTarget = null;
    this.prayerShareUserId = null;
  }

  submitPrayerShare(): void {
    if (!this.prayerShareTarget) {
      return;
    }
    if (this.prayerShareUserId === null || !Number.isInteger(this.prayerShareUserId) || this.prayerShareUserId <= 0) {
      this.errorMessage = 'Saisissez un identifiant utilisateur valide.';
      return;
    }
    this.saving = true;
    this.pastoral.sharePrayerRequest(this.prayerShareTarget.id, this.prayerShareUserId).subscribe({
      next: () => {
        this.saving = false;
        this.showPrayerShareModal = false;
        this.prayerShareTarget = null;
        this.prayerShareUserId = null;
        this.successMessage = 'La demande de prière a été partagée.';
      },
      error: (error: HttpErrorResponse) => {
        this.saving = false;
        this.errorMessage = this.describeError(error);
      },
    });
  }

  openTaskCompletion(task: PastoralTask): void {
    this.taskCompletionTarget = task;
    this.taskCompletionReason = '';
    this.showTaskCompletionModal = true;
  }

  closeTaskCompletion(): void {
    this.showTaskCompletionModal = false;
    this.taskCompletionTarget = null;
    this.taskCompletionReason = '';
  }

  submitTaskCompletion(): void {
    if (!this.taskCompletionTarget) {
      return;
    }
    const reason = this.taskCompletionReason.trim();
    if (!reason) {
      this.errorMessage = 'Le motif de clôture de la tâche est obligatoire.';
      return;
    }
    this.saving = true;
    this.pastoral.updateTask(this.taskCompletionTarget.id, { status: 'DONE', reason }).subscribe({
      next: (updated) => {
        this.saving = false;
        this.tasks = this.tasks.map((task) => (task.id === updated.id ? { ...task, status: updated.status } : task));
        this.dashboardTasks = this.dashboardTasks.map((task) => (task.id === updated.id ? { ...task, status: updated.status } : task));
        this.showTaskCompletionModal = false;
        this.taskCompletionTarget = null;
        this.taskCompletionReason = '';
        this.successMessage = 'La tâche a été marquée comme terminée.';
      },
      error: (error: HttpErrorResponse) => {
        this.saving = false;
        this.errorMessage = this.describeError(error);
      },
    });
  }

  saveWorkflow(): void {
    if (!this.can('pastoral.workflow.manage')) {
      return;
    }
    let statuses: unknown;
    let interactionKinds: unknown;
    try {
      statuses = JSON.parse(this.workflowStatuses);
      interactionKinds = JSON.parse(this.workflowInteractionKinds);
    } catch {
      this.errorMessage = 'Les statuts et types d’interaction doivent contenir un JSON valide.';
      return;
    }
    const payload = {
      statuses,
      interaction_kinds: interactionKinds,
      transitions: this.workflowTransitions
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean),
      retention_days: this.retentionDays,
      archive_after_days: this.archiveAfterDays,
      unassigned_alert_after_days: this.unassignedAlertAfterDays,
      block_close_with_open_items: this.blockCloseWithOpenItems,
    };
    this.saving = true;
    this.errorMessage = '';
    this.pastoral.updateWorkflow(payload).subscribe({
      next: (result) => {
        this.saving = false;
        this.setWorkflow(result);
        this.successMessage = 'Le workflow a été enregistré.';
      },
      error: (error: HttpErrorResponse) => {
        this.saving = false;
        this.errorMessage = this.describeError(error);
      },
    });
  }

  resetCaseFilters(): void {
    this.caseSearch = '';
    this.caseStatusFilter = '';
  }

  resetPrayerFilters(): void {
    this.prayerSearch = '';
    this.prayerStatusFilter = '';
  }

  resetTaskFilters(): void {
    this.taskSearch = '';
    this.taskStatusFilter = '';
  }

  caseSubject(item: PastoralCase): string {
    return item.member_name || item.person_name || 'Identité protégée';
  }

  caseInitials(item: PastoralCase): string {
    return this.initialsFrom(item.member_name || item.person_name || item.title);
  }

  subjectName(item: Member | Person): string {
    return `${item.first_name} ${item.last_name}`.trim();
  }

  statusLabel(status: string): string {
    return this.statusLabels[status] ?? this.humanize(status);
  }

  prayerStatusLabel(status: string): string {
    return this.statusLabels[status] ?? this.humanize(status);
  }

  taskStatusLabel(status: string): string {
    const labels: Record<string, string> = {
      OPEN: 'À faire',
      IN_PROGRESS: 'En cours',
      DONE: 'Terminée',
      CANCELLED: 'Annulée',
    };
    return labels[status] ?? this.statusLabels[status] ?? this.humanize(status);
  }

  sensitivityLabel(sensitivity: string): string {
    return this.statusLabels[sensitivity] ?? this.humanize(sensitivity);
  }

  priorityLabel(priority: string): string {
    return this.statusLabels[priority] ?? this.humanize(priority);
  }

  statusTone(status: string): string {
    switch (status) {
      case 'OPEN':
      case 'ANSWERED':
      case 'DONE':
      case 'COMPLETED':
        return 'tone-green';
      case 'IN_PROGRESS':
      case 'CONFIRMED':
        return 'tone-blue';
      case 'WAITING':
      case 'PLANNED':
      case 'RESCHEDULED':
      case 'NEW':
        return 'tone-amber';
      case 'CLOSED':
        return 'tone-slate';
      case 'ARCHIVED':
      case 'CANCELLED':
        return 'tone-muted';
      case 'MISSED':
        return 'tone-rose';
      default:
        return 'tone-slate';
    }
  }

  taskStatusTone(status: string): string {
    switch (status) {
      case 'DONE':
        return 'tone-green';
      case 'IN_PROGRESS':
        return 'tone-blue';
      case 'CANCELLED':
        return 'tone-muted';
      default:
        return 'tone-amber';
    }
  }

  prayerStatusTone(status: string): string {
    switch (status) {
      case 'NEW':
        return 'tone-amber';
      case 'IN_PROGRESS':
        return 'tone-blue';
      case 'ANSWERED':
        return 'tone-green';
      case 'CLOSED':
        return 'tone-slate';
      default:
        return 'tone-slate';
    }
  }

  sensitivityTone(sensitivity: string): string {
    switch (sensitivity) {
      case 'SENSITIVE':
        return 'tone-amber';
      case 'HIGHLY_SENSITIVE':
        return 'tone-rose';
      default:
        return 'tone-slate';
    }
  }

  priorityTone(priority: string): string {
    switch (priority) {
      case 'LOW':
        return 'tone-slate';
      case 'HIGH':
        return 'tone-amber';
      case 'URGENT':
        return 'tone-rose';
      default:
        return 'tone-blue';
    }
  }

  taskAccentTone(task: PastoralTask): string {
    if (this.isPastDue(task.due_at) && task.status !== 'DONE' && task.status !== 'CANCELLED') {
      return 'tone-rose';
    }
    return this.priorityTone(task.priority);
  }

  isPastDue(value: string | null | undefined): boolean {
    if (!value) {
      return false;
    }
    const date = new Date(value);
    return !Number.isNaN(date.getTime()) && date.getTime() < Date.now();
  }

  formatDate(value: string | null | undefined): string {
    const date = this.parseDate(value);
    return date ? this.dateFormatter.format(date) : '—';
  }

  formatShortDate(value: string | null | undefined): string {
    const date = this.parseDate(value);
    return date ? this.shortDateFormatter.format(date) : '—';
  }

  formatDateTime(value: string | null | undefined): string {
    const date = this.parseDate(value);
    return date ? this.dateTimeFormatter.format(date) : '—';
  }

  private loadDashboardContext(): void {
    if (this.can('pastoral.case.read')) {
      this.pastoral.cases().subscribe({
        next: (result) => {
          this.recentCases = result.results.slice(0, 5);
          if (!this.casePage) {
            this.casePage = result;
          }
        },
        error: () => {
          // The dashboard remains useful with aggregate figures only.
        },
      });
    }
    if (this.hasTaskAccess()) {
      this.pastoral.tasks().subscribe({
        next: (result) => {
          this.dashboardTasks = result;
        },
        error: () => {
          // Task previews are progressive enhancement.
        },
      });
    }
  }

  private loadCases(): void {
    if (!this.can('pastoral.case.read')) {
      return;
    }
    this.pastoral.cases().subscribe({
      next: (result) => {
        this.casePage = result;
        this.recentCases = result.results.slice(0, 5);
      },
      error: (error: HttpErrorResponse) => {
        this.errorMessage = this.describeError(error);
      },
    });
  }

  private loadPrayers(): void {
    if (!this.can('pastoral.prayer.read')) {
      return;
    }
    this.pastoral.prayerRequests().subscribe({
      next: (result) => {
        this.prayers = result.results;
      },
      error: (error: HttpErrorResponse) => {
        this.errorMessage = this.describeError(error);
      },
    });
  }

  private setWorkflow(result: Record<string, unknown>): void {
    this.workflow = result;
    this.workflowStatuses = JSON.stringify(result['statuses'] ?? [], null, 2);
    this.workflowInteractionKinds = JSON.stringify(result['interaction_kinds'] ?? [], null, 2);
    this.workflowTransitions = Array.isArray(result['transitions']) ? (result['transitions'] as string[]).join('\n') : '';
    this.retentionDays = typeof result['retention_days'] === 'number' ? result['retention_days'] : null;
    this.archiveAfterDays = typeof result['archive_after_days'] === 'number' ? result['archive_after_days'] : null;
    this.unassignedAlertAfterDays = typeof result['unassigned_alert_after_days'] === 'number'
      ? result['unassigned_alert_after_days']
      : null;
    this.blockCloseWithOpenItems = result['block_close_with_open_items'] !== false;
    this.workflowStatusPreview = this.readWorkflowOptions(result['statuses']);
    this.workflowInteractionPreview = this.readWorkflowOptions(result['interaction_kinds']);
  }

  private readWorkflowOptions(value: unknown): Array<{ code: string; label: string }> {
    if (!Array.isArray(value)) {
      return [];
    }
    return value
      .filter((entry): entry is { code: string; label?: string } => Boolean(entry && typeof entry === 'object' && 'code' in entry))
      .map((entry) => ({
        code: String(entry.code),
        label: entry.label ? String(entry.label) : this.humanize(String(entry.code)),
      }));
  }

  private emptyCaseForm(): CaseFormState {
    return {
      title: '',
      church_id: this.churches[0]?.church_id ?? '',
      campus_id: '',
      subjectType: 'member',
      subject_id: '',
      category: '',
      sensitivity: 'STANDARD',
    };
  }

  private emptyPrayerForm(): PrayerFormState {
    return {
      church_id: this.churches[0]?.church_id ?? '',
      content: '',
      is_anonymous: false,
      subjectType: 'member',
      subject_id: '',
    };
  }

  private relationId(value: Campus['church'] | Member['church']): string {
    if (typeof value === 'string') {
      return value;
    }
    if (!value) {
      return '';
    }
    return (value as { church_id?: string }).church_id ?? '';
  }

  private initialsFrom(value: string): string {
    const parts = value.trim().split(/\s+/).filter(Boolean);
    if (!parts.length) {
      return 'SP';
    }
    return parts.slice(0, 2).map((part) => part.charAt(0)).join('').toUpperCase();
  }

  private humanize(value: string): string {
    if (!value) {
      return 'Non renseigné';
    }
    return value
      .toLowerCase()
      .replace(/_/g, ' ')
      .replace(/^\p{L}/u, (letter) => letter.toUpperCase());
  }

  private parseDate(value: string | null | undefined): Date | null {
    if (!value) {
      return null;
    }
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  private describeError(error: HttpErrorResponse): string {
    const detail = error.error?.detail;
    if (typeof detail === 'string') {
      return detail;
    }
    if (error.error && typeof error.error === 'object') {
      return Object.values(error.error).flat().join(' ');
    }
    return error.message || 'Une erreur est survenue lors du chargement des données pastorales.';
  }
}
