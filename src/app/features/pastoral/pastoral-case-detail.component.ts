import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, HostListener, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AuthService } from '../../core/services/auth.service';
import { ConfigurationService } from '../../core/services/configuration.service';
import {
  PastoralAssigneeSuggestion,
  PastoralCase,
  PastoralInteraction,
  PastoralNote,
  PastoralService,
  PastoralTask,
} from '../../core/services/pastoral.service';

type DetailTab = 'overview' | 'interactions' | 'notes' | 'tasks' | 'history' | 'audit';

interface DetailTabItem {
  id: DetailTab;
  label: string;
  icon: string;
}

@Component({
  selector: 'app-pastoral-case-detail',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './pastoral-case-detail.component.html',
})
export class PastoralCaseDetailComponent implements OnInit {
  caseId = '';
  caseItem: PastoralCase | null = null;
  interactions: PastoralInteraction[] = [];
  notes: PastoralNote[] = [];
  tasks: PastoralTask[] = [];
  history: Record<string, unknown[]> = {};
  auditEvents: Array<{
    action: string;
    actor: string | null;
    result: string;
    metadata: Record<string, unknown>;
    created_at: string;
  }> = [];
  interactionKinds: Array<{ code: string; label: string }> = [];
  permissions: string[] = [];
  currentUserId: number | null = null;
  assigneeSuggestions: PastoralAssigneeSuggestion[] = [];
  tab: DetailTab = 'overview';
  loading = true;
  saving = false;
  errorMessage = '';
  successMessage = '';

  showAssign = false;
  showShare = false;
  showInteractionForm = false;
  showTaskForm = false;
  showTransition = false;
  showClose = false;
  showReopen = false;
  showInteractionStatus = false;
  showNoteShare = false;
  showTaskCompletion = false;

  assigneeId: number | null = null;
  shareUserId: number | null = null;
  accessLevel: 'READ' | 'EDIT' = 'READ';
  assignmentReason = '';
  transitionReason = '';
  newStatus = '';
  closeReason = '';
  reopenReason = '';
  reopenDueAt = '';

  noteContent = '';
  noteSensitivity = 'PRIVATE';
  editingNoteId: string | null = null;
  noteEditContent = '';
  noteEditReason = '';
  noteHistoryId: string | null = null;
  noteRevisions: Array<{ content: string; actor: string; reason: string; created_at: string }> = [];
  noteShareTarget: PastoralNote | null = null;
  noteShareUserId: number | null = null;

  interactionForm = { kind: 'MEETING', scheduled_at: '', objective: '', location: '' };
  interactionStatusTarget: PastoralInteraction | null = null;
  interactionNextStatus = '';
  interactionStatusReason = '';
  interactionRescheduledAt = '';
  interactionOutcome = '';

  taskForm = { title: '', description: '', due_at: '', assigned_to: null as number | null, priority: 'NORMAL' };
  taskCompletionTarget: PastoralTask | null = null;
  taskCompletionReason = '';

  tabs: DetailTabItem[] = [
    { id: 'overview', label: 'Résumé', icon: 'file' },
    { id: 'interactions', label: 'Interactions', icon: 'calendar' },
    { id: 'notes', label: 'Notes', icon: 'edit' },
    { id: 'tasks', label: 'Tâches', icon: 'check-square' },
    { id: 'history', label: 'Historique', icon: 'clock' },
    { id: 'audit', label: 'Audit', icon: 'shield' },
  ];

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

  private readonly dateFormatter = new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  private readonly dateTimeFormatter = new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  private readonly dayFormatter = new Intl.DateTimeFormat('fr-FR', { day: '2-digit' });
  private readonly monthFormatter = new Intl.DateTimeFormat('fr-FR', { month: 'short' });

  constructor(
    private route: ActivatedRoute,
    private pastoral: PastoralService,
    private configuration: ConfigurationService,
    private auth: AuthService,
  ) {}

  ngOnInit(): void {
    this.caseId = this.route.snapshot.paramMap.get('id') ?? '';
    this.configuration.getAccess().subscribe({
      next: (access) => {
        this.permissions = access.permission_codes;
        this.auth.me().subscribe({
          next: (user) => {
            this.currentUserId = Number(user.id);
          },
          error: (error: HttpErrorResponse) => this.setError(error),
        });
        this.loadCase();
      },
      error: (error: HttpErrorResponse) => {
        this.loading = false;
        this.errorMessage = this.describeError(error);
      },
    });
  }

  @HostListener('document:keydown.escape')
  closeOverlays(): void {
    this.showAssign = false;
    this.showShare = false;
    this.showInteractionForm = false;
    this.showTaskForm = false;
    this.showTransition = false;
    this.showClose = false;
    this.showReopen = false;
    this.showInteractionStatus = false;
    this.showNoteShare = false;
    this.showTaskCompletion = false;
  }

  can(permission: string): boolean {
    return this.permissions.includes(permission);
  }

  get visibleTabs(): DetailTabItem[] {
    return this.tabs.filter((item) => {
      switch (item.id) {
        case 'interactions':
          return this.can('pastoral.interaction.read');
        case 'notes':
          return this.can('pastoral.note.read');
        case 'tasks':
          return this.can('pastoral.task.read');
        case 'audit':
          return this.can('pastoral.audit.read');
        default:
          return true;
      }
    });
  }

  get initials(): string {
    return this.initialsFrom(this.caseItem?.member_name || this.caseItem?.person_name || this.caseItem?.title || 'SP');
  }

  get subjectName(): string {
    return this.caseItem?.member_name || this.caseItem?.person_name || 'Identité protégée';
  }

  get ownerInitials(): string {
    return this.initialsFrom(this.caseItem?.assigned_to_name || 'NA');
  }

  get openTaskCount(): number {
    return this.tasks.filter((task) => task.status === 'OPEN' || task.status === 'IN_PROGRESS').length;
  }

  get upcomingInteractionCount(): number {
    return this.interactions.filter((item) =>
      ['PLANNED', 'CONFIRMED', 'RESCHEDULED'].includes(item.status),
    ).length;
  }

  get notesCount(): number {
    return this.notes.length;
  }

  get availableInteractionKinds(): Array<{ code: string; label: string }> {
    if (this.interactionKinds.length) {
      return this.interactionKinds;
    }
    return [
      { code: 'MEETING', label: 'Rencontre' },
      { code: 'CALL', label: 'Appel' },
      { code: 'VISIT', label: 'Visite' },
      { code: 'MESSAGE', label: 'Message' },
    ];
  }

  get historyGroups(): Array<{
    id: string;
    title: string;
    icon: string;
    items: Array<Record<string, unknown>>;
  }> {
    const meta: Record<string, { title: string; icon: string }> = {
      assignments: { title: 'Attributions', icon: 'users' },
      statuses: { title: 'Changements de statut', icon: 'repeat' },
      interactions: { title: 'Interactions', icon: 'calendar' },
    };
    return Object.entries(this.history)
      .filter(([, rows]) => rows.length)
      .map(([key, rows]) => ({
        id: key,
        title: meta[key]?.title ?? 'Événements',
        icon: meta[key]?.icon ?? 'clock',
        items: rows as Array<Record<string, unknown>>,
      }));
  }

  openTab(tab: DetailTab): void {
    if (!this.visibleTabs.some((item) => item.id === tab)) {
      return;
    }
    this.tab = tab;
    this.errorMessage = '';
    this.successMessage = '';
    switch (tab) {
      case 'interactions':
        this.loadInteractions();
        break;
      case 'notes':
        this.loadNotes();
        break;
      case 'tasks':
        this.loadTasks();
        break;
      case 'history':
        this.loadHistory();
        break;
      case 'audit':
        this.loadAudit();
        break;
      default:
        break;
    }
  }

  openAssign(): void {
    this.showAssign = true;
    this.assigneeId = this.caseItem?.assigned_to ?? null;
    this.assignmentReason = '';
    this.loadAssigneeSuggestions();
  }

  openShare(): void {
    this.showShare = true;
    this.shareUserId = null;
    this.accessLevel = 'READ';
    this.loadAssigneeSuggestions();
  }

  openTransition(): void {
    this.showTransition = true;
    this.newStatus = '';
    this.transitionReason = '';
  }

  openCloseCase(): void {
    this.showClose = true;
    this.closeReason = '';
  }

  openReopenCase(): void {
    this.showReopen = true;
    this.reopenReason = '';
    const date = new Date();
    date.setDate(date.getDate() + 7);
    date.setHours(10, 0, 0, 0);
    this.reopenDueAt = this.toDateTimeLocal(date);
  }

  openInteractionForm(): void {
    const date = new Date();
    date.setDate(date.getDate() + 1);
    date.setHours(10, 0, 0, 0);
    this.interactionForm = {
      kind: this.availableInteractionKinds[0]?.code ?? 'MEETING',
      scheduled_at: this.toDateTimeLocal(date),
      objective: '',
      location: '',
    };
    this.showInteractionForm = true;
  }

  openTaskForm(): void {
    this.showTaskForm = true;
    this.taskForm = {
      title: '',
      description: '',
      due_at: '',
      assigned_to: null,
      priority: 'NORMAL',
    };
    this.loadAssigneeSuggestions();
  }

  openInteractionStatus(interaction: PastoralInteraction, status: string): void {
    this.interactionStatusTarget = interaction;
    this.interactionNextStatus = status;
    this.interactionStatusReason = '';
    this.interactionOutcome = interaction.can_read_outcome ? interaction.outcome ?? '' : '';
    this.interactionRescheduledAt = status === 'RESCHEDULED'
      ? this.toDateTimeLocal(new Date(interaction.scheduled_at))
      : '';
    this.showInteractionStatus = true;
  }

  openNoteShare(note: PastoralNote): void {
    this.noteShareTarget = note;
    this.noteShareUserId = null;
    this.showNoteShare = true;
  }

  openTaskCompletion(task: PastoralTask): void {
    this.taskCompletionTarget = task;
    this.taskCompletionReason = '';
    this.showTaskCompletion = true;
  }

  assignCase(): void {
    if (!this.caseId) {
      return;
    }
    if (!this.assignmentReason.trim()) {
      this.errorMessage = 'Le motif de l’attribution est obligatoire.';
      return;
    }
    this.saving = true;
    this.pastoral.assignCase(this.caseId, {
      assigned_to: this.assigneeId,
      reason: this.assignmentReason.trim(),
    }).subscribe({
      next: (result) => {
        this.caseItem = result;
        this.saving = false;
        this.showAssign = false;
        this.assignmentReason = '';
        this.successMessage = 'L’attribution a été mise à jour.';
        this.loadHistory();
      },
      error: (error: HttpErrorResponse) => this.fail(error),
    });
  }

  shareCase(): void {
    if (!this.caseId) {
      return;
    }
    if (this.shareUserId === null) {
      this.errorMessage = 'Sélectionnez la personne avec qui partager le dossier.';
      return;
    }
    this.saving = true;
    this.pastoral.shareCase(this.caseId, {
      user_id: this.shareUserId,
      access_level: this.accessLevel,
    }).subscribe({
      next: () => {
        this.saving = false;
        this.showShare = false;
        this.shareUserId = null;
        this.successMessage = 'Le dossier a été partagé.';
      },
      error: (error: HttpErrorResponse) => this.fail(error),
    });
  }

  transitionCase(): void {
    if (!this.caseId) {
      return;
    }
    if (!this.newStatus.trim()) {
      this.errorMessage = 'Indiquez le nouveau statut du dossier.';
      return;
    }
    if (!this.transitionReason.trim()) {
      this.errorMessage = 'Le motif du changement de statut est obligatoire.';
      return;
    }
    this.saving = true;
    this.pastoral.transitionCase(this.caseId, {
      status: this.newStatus.trim(),
      reason: this.transitionReason.trim(),
    }).subscribe({
      next: (result) => {
        this.caseItem = result;
        this.saving = false;
        this.showTransition = false;
        this.transitionReason = '';
        this.newStatus = '';
        this.successMessage = 'Le statut du dossier a été mis à jour.';
        this.loadHistory();
      },
      error: (error: HttpErrorResponse) => this.fail(error),
    });
  }

  submitCloseCase(): void {
    if (!this.caseId) {
      return;
    }
    if (!this.closeReason.trim()) {
      this.errorMessage = 'Le motif de clôture est obligatoire.';
      return;
    }
    this.saving = true;
    this.pastoral.closeCase(this.caseId, this.closeReason.trim()).subscribe({
      next: (result) => {
        this.caseItem = result;
        this.saving = false;
        this.showClose = false;
        this.closeReason = '';
        this.successMessage = 'Le dossier a été clôturé.';
        this.loadHistory();
      },
      error: (error: HttpErrorResponse) => this.fail(error),
    });
  }

  submitReopenCase(): void {
    if (!this.caseId) {
      return;
    }
    if (!this.reopenReason.trim()) {
      this.errorMessage = 'Le motif de réouverture est obligatoire.';
      return;
    }
    if (!this.reopenDueAt) {
      this.errorMessage = 'La nouvelle échéance est obligatoire.';
      return;
    }
    const parsedDueAt = new Date(this.reopenDueAt);
    if (Number.isNaN(parsedDueAt.getTime())) {
      this.errorMessage = 'La nouvelle échéance n’est pas valide.';
      return;
    }
    this.saving = true;
    this.pastoral.reopenCase(this.caseId, this.reopenReason.trim(), parsedDueAt.toISOString()).subscribe({
      next: (result) => {
        this.caseItem = result;
        this.saving = false;
        this.showReopen = false;
        this.reopenReason = '';
        this.successMessage = 'Le dossier a été réouvert.';
        this.loadHistory();
      },
      error: (error: HttpErrorResponse) => this.fail(error),
    });
  }

  createInteraction(): void {
    if (!this.caseId) {
      return;
    }
    const scheduledAt = new Date(this.interactionForm.scheduled_at);
    if (Number.isNaN(scheduledAt.getTime())) {
      this.errorMessage = 'Veuillez renseigner une date valide.';
      return;
    }
    this.saving = true;
    this.pastoral.createInteraction(this.caseId, {
      kind: this.interactionForm.kind,
      scheduled_at: scheduledAt.toISOString(),
      objective: this.interactionForm.objective.trim(),
      location: this.interactionForm.location.trim(),
    }).subscribe({
      next: () => {
        this.saving = false;
        this.showInteractionForm = false;
        this.successMessage = 'L’interaction a été planifiée.';
        this.loadInteractions();
        this.loadHistory();
      },
      error: (error: HttpErrorResponse) => this.fail(error),
    });
  }

  submitInteractionStatus(): void {
    if (!this.caseId || !this.interactionStatusTarget) {
      return;
    }
    if (!this.interactionStatusReason.trim()) {
      this.errorMessage = 'Le motif de mise à jour est obligatoire.';
      return;
    }
    const payload: Record<string, unknown> = {
      status: this.interactionNextStatus,
      reason: this.interactionStatusReason.trim(),
    };
    if (this.interactionNextStatus === 'RESCHEDULED') {
      const parsed = new Date(this.interactionRescheduledAt);
      if (Number.isNaN(parsed.getTime())) {
        this.errorMessage = 'La nouvelle date et heure n’est pas valide.';
        return;
      }
      payload['scheduled_at'] = parsed.toISOString();
    }
    if (this.can('pastoral.interaction.outcome.update') && this.interactionOutcome.trim()) {
      payload['outcome'] = this.interactionOutcome.trim();
    }
    this.saving = true;
    this.pastoral.updateInteraction(this.caseId, this.interactionStatusTarget.id, payload).subscribe({
      next: () => {
        this.saving = false;
        this.showInteractionStatus = false;
        this.interactionStatusTarget = null;
        this.interactionStatusReason = '';
        this.successMessage = 'Le statut de l’interaction a été mis à jour.';
        this.loadInteractions();
        this.loadHistory();
      },
      error: (error: HttpErrorResponse) => this.fail(error),
    });
  }

  createNote(): void {
    if (!this.caseId) {
      return;
    }
    if (!this.noteContent.trim()) {
      this.errorMessage = 'Le contenu de la note est obligatoire.';
      return;
    }
    this.saving = true;
    this.pastoral.createNote(this.caseId, {
      content: this.noteContent.trim(),
      sensitivity: this.noteSensitivity,
    }).subscribe({
      next: () => {
        this.saving = false;
        this.noteContent = '';
        this.successMessage = 'La note a été ajoutée.';
        this.loadNotes();
      },
      error: (error: HttpErrorResponse) => this.fail(error),
    });
  }

  createTask(): void {
    if (!this.caseId) {
      return;
    }
    if (!this.taskForm.title.trim() || this.taskForm.assigned_to === null) {
      this.errorMessage = 'Renseignez l’action et son responsable.';
      return;
    }
    const payload: Record<string, unknown> = {
      title: this.taskForm.title.trim(),
      description: this.taskForm.description.trim(),
      assigned_to: this.taskForm.assigned_to,
      priority: this.taskForm.priority,
    };
    if (this.taskForm.due_at) {
      const dueAt = new Date(this.taskForm.due_at);
      if (Number.isNaN(dueAt.getTime())) {
        this.errorMessage = 'Veuillez renseigner une échéance valide.';
        return;
      }
      payload['due_at'] = dueAt.toISOString();
    }
    this.saving = true;
    this.pastoral.createTask(this.caseId, payload).subscribe({
      next: () => {
        this.saving = false;
        this.showTaskForm = false;
        this.taskForm = {
          title: '',
          description: '',
          due_at: '',
          assigned_to: null,
          priority: 'NORMAL',
        };
        this.successMessage = 'La tâche a été créée.';
        this.loadTasks();
      },
      error: (error: HttpErrorResponse) => this.fail(error),
    });
  }

  startNoteEdit(note: PastoralNote): void {
    this.editingNoteId = note.id;
    this.noteEditContent = note.content;
    this.noteEditReason = '';
  }

  cancelNoteEdit(): void {
    this.editingNoteId = null;
    this.noteEditContent = '';
    this.noteEditReason = '';
  }

  saveNoteRevision(note: PastoralNote): void {
    if (!this.caseId) {
      return;
    }
    if (!this.noteEditContent.trim() || !this.noteEditReason.trim()) {
      this.errorMessage = 'Le contenu corrigé et le motif de correction sont obligatoires.';
      return;
    }
    this.saving = true;
    this.pastoral.reviseNote(this.caseId, note.id, {
      content: this.noteEditContent.trim(),
      reason: this.noteEditReason.trim(),
    }).subscribe({
      next: () => {
        this.saving = false;
        this.editingNoteId = null;
        this.noteEditContent = '';
        this.noteEditReason = '';
        this.successMessage = 'La correction a été enregistrée.';
        this.loadNotes();
      },
      error: (error: HttpErrorResponse) => this.fail(error),
    });
  }

  toggleNoteHistory(note: PastoralNote): void {
    if (this.noteHistoryId === note.id) {
      this.noteHistoryId = null;
      this.noteRevisions = [];
      return;
    }
    if (!this.caseId) {
      return;
    }
    this.pastoral.noteHistory(this.caseId, note.id).subscribe({
      next: (history) => {
        this.noteHistoryId = note.id;
        this.noteRevisions = history;
      },
      error: (error: HttpErrorResponse) => this.setError(error),
    });
  }

  submitNoteShare(): void {
    if (!this.caseId || !this.noteShareTarget) {
      return;
    }
    if (this.noteShareUserId === null || !Number.isInteger(this.noteShareUserId) || this.noteShareUserId <= 0) {
      this.errorMessage = 'Saisissez un identifiant utilisateur valide.';
      return;
    }
    this.saving = true;
    this.pastoral.shareNote(this.caseId, this.noteShareTarget.id, this.noteShareUserId).subscribe({
      next: () => {
        this.saving = false;
        this.showNoteShare = false;
        this.noteShareTarget = null;
        this.noteShareUserId = null;
        this.successMessage = 'La note a été partagée.';
      },
      error: (error: HttpErrorResponse) => this.fail(error),
    });
  }

  submitTaskCompletion(): void {
    if (!this.taskCompletionTarget) {
      return;
    }
    if (!this.taskCompletionReason.trim()) {
      this.errorMessage = 'Le motif de clôture de la tâche est obligatoire.';
      return;
    }
    this.saving = true;
    this.pastoral.updateTask(this.taskCompletionTarget.id, {
      status: 'DONE',
      reason: this.taskCompletionReason.trim(),
    }).subscribe({
      next: () => {
        this.saving = false;
        this.showTaskCompletion = false;
        this.taskCompletionTarget = null;
        this.taskCompletionReason = '';
        this.successMessage = 'La tâche a été marquée comme terminée.';
        this.loadTasks();
      },
      error: (error: HttpErrorResponse) => this.fail(error),
    });
  }

  historyCreatedAt(item: Record<string, unknown>): string | null {
    return typeof item['created_at'] === 'string' ? item['created_at'] : null;
  }

  historyTransition(item: Record<string, unknown>, groupId: string): string {
    const previous = item['previous_status'] ?? item['previous_user'] ?? 'Création';
    const next = item['new_status'] ?? item['new_user'] ?? '—';
    if (groupId === 'assignments') {
      return `${previous || 'Non attribué'} → ${next || 'Non attribué'}`;
    }
    return `${this.statusLabel(String(previous || 'Création'))} → ${this.statusLabel(String(next || '—'))}`;
  }

  statusLabel(status: string): string {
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

  interactionKindLabel(kind: string): string {
    const labels: Record<string, string> = {
      MEETING: 'Rencontre',
      CALL: 'Appel',
      VISIT: 'Visite',
      MESSAGE: 'Message',
    };
    return labels[kind] ?? this.humanize(kind);
  }

  interactionKindIcon(kind: string): string {
    const icons: Record<string, string> = {
      MEETING: 'users',
      CALL: 'phone',
      VISIT: 'map-pin',
      MESSAGE: 'mail',
    };
    return icons[kind] ?? 'calendar';
  }

  interactionStatusLabel(status: string): string {
    return this.statusLabels[status] ?? this.humanize(status);
  }

  noteSensitivityLabel(sensitivity: string): string {
    return this.statusLabels[sensitivity] ?? this.humanize(sensitivity);
  }

  auditActionLabel(action: string): string {
    const labels: Record<string, string> = {
      CASE_CREATED: 'Dossier créé',
      CASE_UPDATED: 'Dossier mis à jour',
      CASE_TRANSITIONED: 'Statut modifié',
      CASE_STATUS_CHANGED: 'Statut modifié',
      CASE_ASSIGNED: 'Responsable modifié',
      CASE_SHARED: 'Dossier partagé',
      CASE_SHARE_REVOKED: 'Partage du dossier retiré',
      CASE_CLOSED: 'Dossier clôturé',
      CASE_REOPENED: 'Dossier réouvert',
      CASE_ARCHIVED: 'Dossier archivé',
      INTERACTION_CREATED: 'Interaction planifiée',
      INTERACTION_UPDATED: 'Interaction mise à jour',
      NOTE_CREATED: 'Note ajoutée',
      NOTE_REVISED: 'Note corrigée',
      NOTE_SHARED: 'Note partagée',
      TASK_CREATED: 'Tâche créée',
      TASK_UPDATED: 'Tâche mise à jour',
      PRAYER_CREATED: 'Demande de prière créée',
      PRAYER_UPDATED: 'Demande de prière mise à jour',
      PRAYER_SHARED: 'Demande de prière partagée',
      WORKFLOW_UPDATED: 'Workflow mis à jour',
    };
    return labels[action] ?? this.humanize(action);
  }

  auditResultLabel(result: string): string {
    if (result === 'SUCCESS') {
      return 'Succès';
    }
    if (result === 'DENIED') {
      return 'Refusé';
    }
    return this.humanize(result);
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

  interactionStatusTone(status: string): string {
    switch (status) {
      case 'COMPLETED':
        return 'tone-green';
      case 'CONFIRMED':
        return 'tone-blue';
      case 'PLANNED':
      case 'RESCHEDULED':
        return 'tone-amber';
      case 'MISSED':
        return 'tone-rose';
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

  noteSensitivityTone(sensitivity: string): string {
    switch (sensitivity) {
      case 'CASE_TEAM':
        return 'tone-blue';
      case 'RESTRICTED':
        return 'tone-rose';
      default:
        return 'tone-slate';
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

  noteInitials(note: PastoralNote): string {
    return this.initialsFrom(note.author_name || 'Note');
  }

  formatDate(value: string | null | undefined): string {
    const date = this.parseDate(value);
    return date ? this.dateFormatter.format(date) : '—';
  }

  formatDateTime(value: string | null | undefined): string {
    const date = this.parseDate(value);
    return date ? this.dateTimeFormatter.format(date) : '—';
  }

  formatDay(value: string | null | undefined): string {
    const date = this.parseDate(value);
    return date ? this.dayFormatter.format(date) : '—';
  }

  formatMonth(value: string | null | undefined): string {
    const date = this.parseDate(value);
    return date ? this.monthFormatter.format(date) : '—';
  }

  private loadCase(): void {
    if (!this.caseId) {
      this.loading = false;
      this.errorMessage = 'Le dossier pastoral demandé est introuvable.';
      return;
    }
    this.loading = true;
    this.pastoral.caseDetail(this.caseId).subscribe({
      next: (result) => {
        this.caseItem = result;
        this.newStatus = '';
        this.loading = false;
        if (this.can('pastoral.interaction.read')) {
          this.loadInteractionKinds();
          this.loadInteractions();
        }
        if (this.can('pastoral.note.read')) {
          this.loadNotes();
        }
        if (this.can('pastoral.task.read')) {
          this.loadTasks();
        }
        if (this.can('pastoral.case.assign') || this.can('pastoral.case.share') || this.can('pastoral.task.create')) {
          this.loadAssigneeSuggestions();
        }
      },
      error: (error: HttpErrorResponse) => {
        this.loading = false;
        this.fail(error);
      },
    });
  }

  private loadInteractionKinds(): void {
    if (!this.caseId) {
      return;
    }
    this.pastoral.interactionKinds(this.caseId).subscribe({
      next: (kinds) => {
        this.interactionKinds = kinds;
      },
      error: () => {
        // The built-in interaction kinds remain available as a fallback.
      },
    });
  }

  private loadInteractions(): void {
    if (!this.caseId || !this.can('pastoral.interaction.read')) {
      return;
    }
    this.pastoral.interactions(this.caseId).subscribe({
      next: (result) => {
        this.interactions = result;
      },
      error: (error: HttpErrorResponse) => this.setError(error),
    });
  }

  private loadNotes(): void {
    if (!this.caseId || !this.can('pastoral.note.read')) {
      return;
    }
    this.pastoral.notes(this.caseId).subscribe({
      next: (result) => {
        this.notes = result;
      },
      error: (error: HttpErrorResponse) => this.setError(error),
    });
  }

  private loadTasks(): void {
    if (!this.caseId || !this.can('pastoral.task.read')) {
      return;
    }
    this.pastoral.tasks(this.caseId).subscribe({
      next: (result) => {
        this.tasks = result;
      },
      error: (error: HttpErrorResponse) => this.setError(error),
    });
  }

  private loadHistory(): void {
    if (!this.caseId) {
      return;
    }
    this.pastoral.caseHistory(this.caseId).subscribe({
      next: (result) => {
        this.history = result;
      },
      error: (error: HttpErrorResponse) => this.setError(error),
    });
  }

  private loadAudit(): void {
    if (!this.caseId || !this.can('pastoral.audit.read')) {
      return;
    }
    this.pastoral.caseAudit(this.caseId).subscribe({
      next: (result) => {
        this.auditEvents = result;
      },
      error: (error: HttpErrorResponse) => this.setError(error),
    });
  }

  private loadAssigneeSuggestions(): void {
    if (!this.caseId) {
      return;
    }
    this.pastoral.assigneeSuggestions(this.caseId).subscribe({
      next: (suggestions) => {
        this.assigneeSuggestions = suggestions;
      },
      error: (error: HttpErrorResponse) => this.setError(error),
    });
  }

  private fail(error: HttpErrorResponse): void {
    this.saving = false;
    this.setError(error);
  }

  private setError(error: HttpErrorResponse): void {
    const detail = error.error?.detail;
    this.errorMessage = typeof detail === 'string'
      ? detail
      : error.error && typeof error.error === 'object'
        ? Object.values(error.error).flat().join(' ')
        : error.message || 'Une erreur est survenue lors de la requête pastorale.';
  }

  private describeError(error: HttpErrorResponse): string {
    const detail = error.error?.detail;
    return typeof detail === 'string' ? detail : error.message || 'Impossible de charger les autorisations.';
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

  private toDateTimeLocal(date: Date): string {
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
}
