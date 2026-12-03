import { CommonModule } from '@angular/common';
import { Component, HostListener, OnInit } from '@angular/core';
import { FormBuilder, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { catchError, finalize, forkJoin, of } from 'rxjs';
import { AttendanceAlert, AttendanceCampus, AttendanceChurch, AttendanceManagerContext, AttendanceMember, AttendancePolicy, AttendanceSession, AttendanceSessionType, AttendanceWeeklyReport, ExpectedParticipant, MemberAttendanceHistory } from '../../core/models/attendance';
import { ChurchStructure } from '../../core/models/ministry-tribe';
import { AttendanceService } from '../../core/services/attendance.service';
import { MinistryTribeService } from '../../core/services/ministry-tribe.service';

@Component({
  standalone: true,
  selector: 'app-attendance',
  imports: [CommonModule, FormsModule, ReactiveFormsModule],
  templateUrl: './attendance.component.html',
})
export class AttendanceComponent implements OnInit {
  sessions: AttendanceSession[] = [];
  participants: ExpectedParticipant[] = [];
  members: AttendanceMember[] = [];
  churchMembers: AttendanceMember[] = [];
  churches: AttendanceChurch[] = [];
  campuses: AttendanceCampus[] = [];
  ministries: ChurchStructure[] = [];
  tribes: ChurchStructure[] = [];
  sessionTypes: AttendanceSessionType[] = [];
  alerts: AttendanceAlert[] = [];
  memberHistory: MemberAttendanceHistory[] = [];
  historyMemberId: string | null = null;
  report: AttendanceWeeklyReport | null = null;
  selectedSession: AttendanceSession | null = null;
  selectedCampuses: AttendanceCampus[] = [];
  activeView: 'overview' | 'sessions' | 'reports' | 'alerts' = 'overview';
  statusFilter = '';
  methods = ['MANUAL', 'LIST'];
  selectedMemberIds: string[] = [];
  memberToAdd = '';
  showCreate = false;
  showTypeForm = false;

  /* ---- Presence overview / pointage state ---- */
  selectedDate = this.dateKey(new Date());
  pageChurchId = '';
  rosterSearch = '';
  rosterFilter: 'ALL' | 'PRESENT' | 'LATE' | 'ABSENT' | 'UNMARKED' = 'ALL';
  participantPageIndex = 0;
  readonly participantPageSize = 7;
  showParticipantTools = false;
  participantModalOpen = false;
  activeParticipant: ExpectedParticipant | null = null;

  /* ---- Session dense table state ---- */
  openMenuId: string | null = null;
  menuPosition = { top: 0, left: 0 };
  sessionSortField: 'title' | 'type' | 'location' | 'starts_at' | 'status' = 'starts_at';
  sessionSortDirection: 'asc' | 'desc' = 'desc';
  selectedSessionIds = new Set<string>();
  sessionPageIndex = 0;
  readonly sessionPageSize = 10;

  loading = false;
  saving = false;
  errorMessage = '';
  successMessage = '';
  form: FormGroup;
  typeForm: FormGroup;
  visitorForm: FormGroup;
  reportStart: string;
  reportEnd: string;
  policyChurchId = '';
  reportChurchId = '';
  isOrganizationAdmin = false;
  churchSelectionFixed = false;
  policy: Omit<AttendancePolicy, 'id' | 'church'> = {
    consecutive_absences: 3,
    minimum_attendance_rate: 60,
    observation_weeks: 8,
    evaluation_frequency: 'DAILY',
    count_excused_absences: false,
  };

  constructor(
    private fb: FormBuilder,
    private attendance: AttendanceService,
    private structures: MinistryTribeService,
  ) {
    const starts = new Date();
    starts.setHours(9, 0, 0, 0);
    const ends = new Date(starts.getTime() + 2 * 60 * 60 * 1000);
    this.form = this.fb.group({
      title: ['', Validators.required],
      church_id: ['', Validators.required],
      campus_id: [''],
      session_type_id: [''],
      ministry_id: [''],
      tribe_id: [''],
      starts_at: [this.toLocalInput(starts), Validators.required],
      ends_at: [this.toLocalInput(ends), Validators.required],
      population_rule: [''],
      tolerance_minutes: [15, [Validators.required, Validators.min(0), Validators.max(240)]],
      recurrence_frequency: ['NONE'],
    });
    this.typeForm = this.fb.group({
      name: ['', Validators.required],
      population_rule: ['ALL_MEMBERS', Validators.required],
      tolerance_minutes: [15, [Validators.required, Validators.min(0), Validators.max(240)]],
    });
    this.visitorForm = this.fb.group({
      first_name: ['', Validators.required],
      last_name: ['', Validators.required],
      phone: [''],
      reusable: [false],
    });
    const weekStart = new Date(starts);
    weekStart.setDate(starts.getDate() - starts.getDay() + 1);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 6);
    this.reportStart = this.dateKey(weekStart);
    this.reportEnd = this.dateKey(weekEnd);
  }

  ngOnInit(): void {
    this.form.controls['church_id'].valueChanges.subscribe((churchId) => {
      this.selectedCampuses = this.campuses.filter((campus) => campus.church === churchId);
      if (!this.selectedCampuses.some((campus) => campus.campus_id === this.form.controls['campus_id'].value)) {
        this.form.controls['campus_id'].setValue('');
      }
      this.selectedMemberIds = [];
      this.churchMembers = this.members.filter((member) => member.church_id === churchId);
      this.ministries = [];
      this.tribes = [];
      if (churchId && this.isOrganizationAdmin) {
        this.structures.list('ministries', churchId).subscribe({
          next: (items) => this.ministries = items,
          error: (error) => this.showError(error),
        });
        this.structures.list('tribes', churchId).subscribe({
          next: (items) => this.tribes = items,
          error: (error) => this.showError(error),
        });
      }
    });
    this.form.controls['session_type_id'].valueChanges.subscribe((id) => {
      const type = this.sessionTypes.find((item) => item.id === id);
      if (type) {
        this.form.controls['population_rule'].setValue('');
        this.form.controls['tolerance_minutes'].setValue(type.tolerance_minutes);
        this.methods = [...type.default_methods];
      }
    });
    const today = new Date();
    const start = new Date(today);
    start.setDate(today.getDate() - today.getDay() + 1);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    this.attendance.managerContext().subscribe({
      next: (context) => this.loadInitialData(context, start, end),
      error: (error) => this.showError(error),
    });
  }

  private loadInitialData(context: AttendanceManagerContext, start: Date, end: Date): void {
    this.isOrganizationAdmin = context.is_organization_admin;
    this.churchSelectionFixed = context.church_selection_fixed;
    forkJoin({
      sessions: this.attendance.listSessions({ limit: 100 }),
      members: this.attendance.listMembers(),
      types: this.attendance.listTypes(),
      policies: this.attendance.listPolicies(),
      alerts: this.attendance.listAlerts().pipe(catchError(() => of([]))),
    }).subscribe({
      next: ({ sessions, members, types, policies, alerts }) => {
        this.churches = context.churches;
        this.campuses = context.campuses;
        this.sessions = sessions.results;
        this.members = members;
        this.sessionTypes = types.results;
        this.alerts = alerts;
        this.policyChurchId = context.default_church_id ?? this.churches[0]?.church_id ?? '';
        this.pageChurchId = this.churchSelectionFixed
          ? this.policyChurchId
          : this.isOrganizationAdmin ? '' : this.policyChurchId;
        this.reportChurchId = this.churchSelectionFixed
          ? this.policyChurchId
          : this.isOrganizationAdmin ? '' : this.policyChurchId;
        if (context.default_church_id && this.churchSelectionFixed) {
          this.form.controls['church_id'].setValue(context.default_church_id);
        } else if (this.churches.length === 1) {
          this.form.controls['church_id'].setValue(this.churches[0].church_id);
        }
        const savedPolicy = policies.find((item) => item.church === this.policyChurchId);
        if (savedPolicy) this.policy = this.policyValues(savedPolicy);
        const preferred = this.preferredSession(this.sessions);
        if (preferred) this.selectSession(preferred);
        this.attendance.report(this.dateKey(start), this.dateKey(end), this.reportChurchId || undefined).subscribe({
          next: (report) => this.report = report,
          error: (error) => this.showError(error),
        });
      },
      error: (error) => this.showError(error),
    });
  }

  loadSessions(): void {
    this.loading = true;
    this.attendance.listSessions({
      status: this.statusFilter || undefined,
      church_id: this.pageChurchId || undefined,
      limit: 100,
    }).pipe(
      finalize(() => this.loading = false),
    ).subscribe({
      next: (page) => {
        const previousId = this.selectedSession?.id;
        this.sessions = page.results;
        this.sessionPageIndex = Math.min(this.sessionPageIndex, Math.max(0, this.sessionPageCount - 1));
        let selected = previousId ? this.sessions.find((session) => session.id === previousId) : undefined;
        selected = selected ?? this.preferredSession(this.sessions) ?? undefined;
        if (selected) this.selectSession(selected);
        else {
          this.selectedSession = null;
          this.participants = [];
        }
      },
      error: (error) => this.showError(error),
    });
  }

  selectSession(session: AttendanceSession): void {
    this.selectedSession = session;
    this.participantPageIndex = 0;
    this.participantModalOpen = false;
    this.activeParticipant = null;
    this.attendance.expected(session.id).subscribe({
      next: (participants) => {
        this.participants = participants;
        if (this.activeParticipant) {
          this.activeParticipant = participants.find((participant) => participant.id === this.activeParticipant?.id) ?? null;
        }
      },
      error: (error) => this.showError(error),
    });
  }

  createSession(): void {
    if (this.form.invalid || this.methods.length === 0) {
      this.form.markAllAsTouched();
      this.errorMessage = this.methods.length ? 'Vérifiez les champs obligatoires.' : 'Activez au moins une méthode de pointage.';
      return;
    }
    const value = this.form.getRawValue();
    const populationRule = value.population_rule || this.sessionTypes.find((item) => item.id === value.session_type_id)?.population_rule || 'ALL_MEMBERS';
    if (populationRule === 'MANUAL' && this.selectedMemberIds.length === 0) {
      this.errorMessage = 'Sélectionnez au moins un membre attendu.';
      return;
    }
    if (populationRule === 'MINISTRY' && !value.ministry_id) {
      this.errorMessage = 'Sélectionnez le ministère concerné.';
      return;
    }
    if (populationRule === 'TRIBE' && !value.tribe_id) {
      this.errorMessage = 'Sélectionnez la tribu concernée.';
      return;
    }
    this.saving = true;
    this.errorMessage = '';
    this.attendance.createSession({
      title: value.title!,
      church_id: value.church_id!,
      campus_id: value.campus_id || null,
      session_type_id: value.session_type_id || null,
      ministry_id: populationRule === 'MINISTRY' ? value.ministry_id : null,
      tribe_id: populationRule === 'TRIBE' ? value.tribe_id : null,
      member_ids: populationRule === 'MANUAL' ? this.selectedMemberIds : undefined,
      starts_at: new Date(value.starts_at!).toISOString(),
      ends_at: new Date(value.ends_at!).toISOString(),
      population_rule: populationRule as 'ALL_MEMBERS' | 'MINISTRY' | 'TRIBE' | 'MANUAL',
      allowed_methods: this.methods,
      tolerance_minutes: Number(value.tolerance_minutes),
      recurrence_frequency: value.recurrence_frequency as 'NONE' | 'WEEKLY' | 'MONTHLY',
    }).pipe(finalize(() => this.saving = false)).subscribe({
      next: (result) => {
        this.successMessage = result.generated_sessions.length > 1
          ? `${result.generated_sessions.length} séances ont été créées et leurs listes figées.`
          : 'La séance et sa liste attendue ont été créées.';
        this.showCreate = false;
        this.selectedDate = this.dateKey(new Date(result.session.starts_at));
        this.loadSessions();
        this.selectSession(result.session);
      },
      error: (error) => this.showError(error),
    });
  }

  get effectivePopulationRule(): string {
    const value = this.form.controls['population_rule'].value;
    return value || this.sessionTypes.find((item) => item.id === this.form.controls['session_type_id'].value)?.population_rule || 'ALL_MEMBERS';
  }

  createType(): void {
    this.typeForm.markAllAsTouched();
    if (this.typeForm.invalid) return;
    const value = this.typeForm.getRawValue();
    this.saving = true;
    this.attendance.createType({
      name: value.name!,
      population_rule: value.population_rule,
      default_methods: ['MANUAL', 'LIST'],
      tolerance_minutes: Number(value.tolerance_minutes),
    }).pipe(finalize(() => this.saving = false)).subscribe({
      next: (type) => {
        this.sessionTypes = [...this.sessionTypes, type].sort((a, b) => a.name.localeCompare(b.name));
        this.form.controls['session_type_id'].setValue(type.id);
        this.typeForm.reset({ name: '', population_rule: 'ALL_MEMBERS', tolerance_minutes: 15 });
        this.successMessage = 'Type de séance créé.';
      },
      error: (error) => this.showError(error),
    });
  }

  toggleMember(memberId: string, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.selectedMemberIds = checked
      ? [...this.selectedMemberIds, memberId]
      : this.selectedMemberIds.filter((id) => id !== memberId);
  }

  addVisitor(session: AttendanceSession): void {
    if (this.visitorForm.invalid) return;
    const value = this.visitorForm.getRawValue();
    this.attendance.addVisitor(session.id, {
      first_name: value.first_name!,
      last_name: value.last_name!,
      phone: value.phone || undefined,
      reusable: value.reusable,
    }).subscribe({
      next: () => {
        this.visitorForm.reset({ first_name: '', last_name: '', phone: '', reusable: false });
        this.successMessage = 'Visiteur ajouté à la liste attendue.';
        this.selectSession(session);
      },
      error: (error) => this.showError(error),
    });
  }

  get availableMembers(): AttendanceMember[] {
    const churchId = this.selectedSession?.church;
    if (!churchId) return [];
    const included = new Set(this.participants.filter((participant) => participant.expected_for_absence).map((participant) => participant.member_id));
    return this.members.filter((member) => member.church_id === churchId && !included.has(member.id));
  }

  addExpectedMember(session: AttendanceSession): void {
    if (!this.memberToAdd) return;
    const reason = prompt('Motif de l’ajout à la liste figée :');
    if (!reason?.trim()) return;
    this.attendance.addExpectedMember(session.id, this.memberToAdd, reason).subscribe({
      next: () => {
        this.memberToAdd = '';
        this.successMessage = 'Membre ajouté à la liste attendue avec un motif tracé.';
        this.selectSession(session);
        this.loadSessions();
      },
      error: (error) => this.showError(error),
    });
  }

  removeExpected(session: AttendanceSession, participant: ExpectedParticipant): void {
    const reason = prompt(`Motif du retrait de ${participant.first_name} ${participant.last_name} :`);
    if (!reason?.trim()) return;
    this.attendance.removeExpectedParticipant(session.id, participant.id, reason).subscribe({
      next: () => {
        this.successMessage = 'Membre retiré de la liste avec un motif tracé.';
        this.closeParticipantModal();
        this.selectSession(session);
        this.loadSessions();
      },
      error: (error) => this.showError(error),
    });
  }

  submitExcuse(participant: ExpectedParticipant): void {
    if (!participant.attendance) return;
    const reason = prompt('Motif de l’absence :');
    if (!reason?.trim()) return;
    this.attendance.submitExcuse(participant.attendance.id, reason).subscribe({
      next: () => {
        this.successMessage = 'Justification transmise pour validation.';
        this.closeParticipantModal();
        if (this.selectedSession) this.selectSession(this.selectedSession);
      },
      error: (error) => this.showError(error),
    });
  }

  decideExcuse(excuseId: string, approve: boolean): void {
    this.attendance.decideExcuse(excuseId, approve ? 'approve' : 'reject').subscribe({
      next: () => {
        this.successMessage = approve ? 'Justification approuvée.' : 'Justification refusée.';
        if (this.selectedSession) this.selectSession(this.selectedSession);
      },
      error: (error) => this.showError(error),
    });
  }

  earlyDeparture(participant: ExpectedParticipant): void {
    if (!participant.attendance) return;
    const reason = prompt('Motif du départ anticipé (facultatif) :') ?? '';
    this.attendance.earlyDeparture(participant.attendance.id, reason).subscribe({
      next: () => {
        this.successMessage = 'Départ anticipé enregistré.';
        this.closeParticipantModal();
        if (this.selectedSession) this.selectSession(this.selectedSession);
      },
      error: (error) => this.showError(error),
    });
  }

  correctAttendance(participant: ExpectedParticipant): void {
    if (!participant.attendance) return;
    const nextStatus = prompt('Nouveau statut : PRESENT, ABSENT, LATE, EXCUSED ou EARLY_DEPARTURE', participant.attendance.status);
    if (!nextStatus || !['PRESENT', 'ABSENT', 'LATE', 'EXCUSED', 'EARLY_DEPARTURE'].includes(nextStatus)) return;
    const reason = prompt('Motif obligatoire de la correction :');
    if (!reason?.trim()) return;
    this.attendance.correctAttendance(participant.attendance.id, nextStatus, reason).subscribe({
      next: () => {
        this.successMessage = 'Statut corrigé et historique conservé.';
        this.closeParticipantModal();
        if (this.selectedSession) this.selectSession(this.selectedSession);
      },
      error: (error) => this.showError(error),
    });
  }

  loadMemberHistory(participant: ExpectedParticipant): void {
    if (!participant.member_id) return;
    this.attendance.attendanceHistory(participant.member_id).subscribe({
      next: (page) => {
        this.historyMemberId = participant.member_id;
        this.memberHistory = page.results;
      },
      error: (error) => this.showError(error),
    });
  }

  transition(session: AttendanceSession, action: 'open' | 'close' | 'cancel'): void {
    this.openMenuId = null;
    if (action === 'cancel' && !confirm('Annuler cette séance ? Elle ne sera pas comptée comme une absence.')) return;
    this.attendance.transition(session.id, action).subscribe({
      next: (updated) => {
        this.successMessage = action === 'close' ? 'La séance est clôturée et les absences ont été calculées.' : `Séance ${this.statusLabel(updated.status).toLowerCase()}.`;
        this.refreshSelected(updated);
      },
      error: (error) => this.showError(error),
    });
  }

  viewSessionDetails(session: AttendanceSession): void {
    this.openMenuId = null;
    this.selectSession(session);
  }

  archiveSession(session: AttendanceSession): void {
    this.openMenuId = null;
    if (!confirm(`Archiver la séance « ${session.title} » ?`)) return;
    const reason = prompt('Motif de l\'archivage (facultatif) :') ?? '';
    this.attendance.transition(session.id, 'cancel', reason).subscribe({
      next: (updated) => {
        this.successMessage = 'La séance a été archivée.';
        this.refreshSelected(updated);
      },
      error: (error) => this.showError(error),
    });
  }

  checkIn(session: AttendanceSession, participant: ExpectedParticipant): void {
    this.attendance.checkIn(session.id, participant.id, 'LIST').subscribe({
      next: () => {
        this.successMessage = `${participant.first_name} ${participant.last_name} a été pointé(e).`;
        this.closeParticipantModal();
        this.selectSession(session);
        this.loadSessions();
      },
      error: (error) => this.showError(error),
    });
  }

  canListCheckIn(session: AttendanceSession): boolean {
    return session.allowed_methods.includes('LIST');
  }

  toggleMethod(method: string, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    this.methods = checked ? [...this.methods, method] : this.methods.filter((item) => item !== method);
  }

  countStatus(status: string): number {
    return this.sessions.filter((session) => session.status === status).length;
  }

  loadReport(): void {
    if (!this.reportStart || !this.reportEnd) return;
    if (!this.isOrganizationAdmin && !this.reportChurchId) {
      this.report = null;
      return;
    }
    this.attendance.report(this.reportStart, this.reportEnd, this.reportChurchId || undefined).subscribe({
      next: (report) => this.report = report,
      error: (error) => this.showError(error),
    });
  }

  loadAlerts(): void {
    forkJoin({ alerts: this.attendance.listAlerts(), policies: this.attendance.listPolicies() }).subscribe({
      next: ({ alerts, policies }) => {
        this.alerts = alerts;
        const selected = policies.find((item) => item.church === this.policyChurchId);
        if (selected) this.policy = this.policyValues(selected);
      },
      error: (error) => this.showError(error),
    });
  }

  loadPolicy(): void {
    this.attendance.listPolicies().subscribe({
      next: (policies) => {
        const saved = policies.find((item) => item.church === this.policyChurchId);
        this.policy = saved ? this.policyValues(saved) : {
          consecutive_absences: 3,
          minimum_attendance_rate: 60,
          observation_weeks: 8,
          evaluation_frequency: 'DAILY',
          count_excused_absences: false,
        };
      },
      error: (error) => this.showError(error),
    });
  }

  savePolicy(): void {
    if (!this.policyChurchId) return;
    this.attendance.savePolicy(this.policyChurchId, this.policy).subscribe({
      next: (policy) => {
        this.policy = this.policyValues(policy);
        this.successMessage = 'Règles d’assiduité enregistrées.';
      },
      error: (error) => this.showError(error),
    });
  }

  alertAction(alert: AttendanceAlert, action: 'seen' | 'take'): void {
    this.attendance.alertAction(alert.id, action).subscribe({
      next: ({ alert: updated }) => this.replaceAlert(updated),
      error: (error) => this.showError(error),
    });
  }

  resolveAlert(alert: AttendanceAlert): void {
    const note = prompt('Note de suivi ou prise de contact (facultatif) :') ?? '';
    this.attendance.alertAction(alert.id, 'resolve', note).subscribe({
      next: ({ alert: updated }) => this.replaceAlert(updated),
      error: (error) => this.showError(error),
    });
  }

  alertLabel(rule: string): string {
    return rule === 'CONSECUTIVE_ABSENCES' ? 'Absences consécutives' : 'Taux d’assiduité faible';
  }

  alertStatusLabel(status: string): string {
    return ({ NEW: 'Nouvelle', SEEN: 'Consultée', IN_PROGRESS: 'En traitement', RESOLVED: 'Résolue' } as Record<string, string>)[status] ?? status;
  }

  statusLabel(status: string): string {
    return ({ PLANNED: 'Planifiée', IN_PROGRESS: 'En cours', CLOSED: 'Clôturée', CANCELLED: 'Annulée' } as Record<string, string>)[status] ?? status;
  }

  attendanceLabel(status: string): string {
    return ({ PRESENT: 'Présent', ABSENT: 'Absent', LATE: 'En retard', EXCUSED: 'Excusé', EARLY_DEPARTURE: 'Départ anticipé' } as Record<string, string>)[status] ?? status;
  }

  initials(participant: ExpectedParticipant): string {
    return `${participant.first_name.charAt(0)}${participant.last_name.charAt(0)}`.toUpperCase();
  }

  /* ---- Presence overview getters ---- */
  get selectedChurchName(): string {
    return this.churches.find((church) => church.church_id === this.pageChurchId)?.name ?? 'Toutes les églises';
  }

  get heroSession(): AttendanceSession | null {
    return this.selectedSession ?? this.preferredSession(this.sessions);
  }

  private preferredSession(list: AttendanceSession[]): AttendanceSession | null {
    if (!list.length) return null;
    const current = list.find((session) => session.status === 'IN_PROGRESS');
    if (current) return current;
    const now = Date.now();
    const upcoming = list
      .filter((session) => session.status === 'PLANNED' && new Date(session.starts_at).getTime() >= now)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0];
    if (upcoming) return upcoming;
    const day = list
      .filter((session) => this.dateKey(this.parseDate(session.starts_at)) === this.selectedDate)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    return day[0] ?? list[0] ?? null;
  }

  get daySessions(): AttendanceSession[] {
    return this.sessions
      .filter((session) => this.dateKey(this.parseDate(session.starts_at)) === this.selectedDate)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  }

  get displaySessions(): AttendanceSession[] {
    const day = this.daySessions;
    if (day.length) return day.slice(0, 3);
    const now = Date.now();
    const upcoming = this.sessions
      .filter((session) => session.status === 'IN_PROGRESS' || (session.status === 'PLANNED' && new Date(session.starts_at).getTime() >= now))
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    return (upcoming.length ? upcoming : [...this.sessions].sort((a, b) => a.starts_at.localeCompare(b.starts_at))).slice(0, 3);
  }

  get sessionListTitle(): string {
    if (this.daySessions.length) return 'Séances du jour';
    const now = Date.now();
    const hasUpcoming = this.sessions.some((session) => session.status === 'IN_PROGRESS' || (session.status === 'PLANNED' && new Date(session.starts_at).getTime() >= now));
    return hasUpcoming ? 'Prochaines séances' : 'Dernières séances';
  }

  get sessionListEyebrow(): string {
    return this.daySessions.length ? this.selectedDateLongLabel : 'À venir';
  }

  get displayExpectedCount(): number {
    return this.displaySessions.reduce((total, session) => total + session.expected_count, 0);
  }

  get dayPresentCount(): number {
    return this.daySessions.reduce((total, session) => total + session.present_count, 0);
  }

  get dayExpectedCount(): number {
    return this.daySessions.reduce((total, session) => total + session.expected_count, 0);
  }

  get focusRate(): number {
    if (this.report) return Math.round(Number(this.report.attendance.attendance_rate));
    const expected = this.dayExpectedCount;
    return expected ? Math.round(this.dayPresentCount * 100 / expected) : 0;
  }

  get reportRateLabel(): string {
    if (!this.report) return '0';
    const value = Number(this.report.attendance.attendance_rate);
    return Number.isInteger(value) ? String(value) : value.toFixed(1);
  }

  get nextSession(): AttendanceSession | null {
    const now = Date.now();
    const upcoming = this.sessions
      .filter((session) => session.status === 'PLANNED' && new Date(session.starts_at).getTime() >= now)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    return upcoming[0] ?? this.sessions.find((session) => session.status === 'PLANNED') ?? null;
  }

  get activeAlerts(): AttendanceAlert[] {
    return this.alerts.filter((alert) => alert.status !== 'RESOLVED');
  }

  get activeAlertCount(): number {
    return this.activeAlerts.length;
  }

  get visibleAlerts(): AttendanceAlert[] {
    return this.activeAlerts.slice(0, 3);
  }

  get weekSessions(): AttendanceSession[] {
    const start = this.startOfWeek(this.parseDate(this.selectedDate));
    const end = new Date(start);
    end.setDate(start.getDate() + 7);
    return this.sessions.filter((session) => {
      const date = this.parseDate(session.starts_at);
      return date >= start && date < end;
    });
  }

  get weekRate(): number {
    const expected = this.weekSessions.reduce((total, session) => total + session.expected_count, 0);
    const present = this.weekSessions.reduce((total, session) => total + session.present_count, 0);
    return expected ? Math.round(present * 100 / expected) : 0;
  }

  get weeklyBars(): Array<{ label: string; rate: number; current: boolean }> {
    const labels = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
    const monday = this.startOfWeek(this.parseDate(this.selectedDate));
    return labels.map((label, index) => {
      const day = new Date(monday);
      day.setDate(monday.getDate() + index);
      const key = this.dateKey(day);
      const sessions = this.sessions.filter((session) => this.dateKey(this.parseDate(session.starts_at)) === key);
      const expected = sessions.reduce((total, session) => total + session.expected_count, 0);
      const present = sessions.reduce((total, session) => total + session.present_count, 0);
      return { label, rate: expected ? Math.round(present * 100 / expected) : 0, current: key === this.selectedDate };
    });
  }

  get campusRates(): Array<{ name: string; rate: number; present: number }> {
    const groups = new Map<string, { expected: number; present: number }>();
    for (const session of this.weekSessions) {
      const name = session.campus_name || session.church_name || 'Sans campus';
      const current = groups.get(name) ?? { expected: 0, present: 0 };
      current.expected += session.expected_count;
      current.present += session.present_count;
      groups.set(name, current);
    }
    return [...groups.entries()]
      .filter(([, value]) => value.expected > 0)
      .map(([name, value]) => ({
        name,
        present: value.present,
        rate: Math.min(100, Math.round(value.present * 100 / value.expected)),
      }))
      .sort((a, b) => b.rate - a.rate)
      .slice(0, 3);
  }

  get filteredParticipants(): ExpectedParticipant[] {
    const search = this.normalizeText(this.rosterSearch.trim());
    return this.participants.filter((participant) => {
      if (search && !this.normalizeText(`${participant.first_name} ${participant.last_name}`).includes(search)) return false;
      const status = participant.attendance?.status;
      switch (this.rosterFilter) {
        case 'PRESENT':
          return status === 'PRESENT' || status === 'EARLY_DEPARTURE';
        case 'LATE':
          return status === 'LATE';
        case 'ABSENT':
          return status === 'ABSENT' || status === 'EXCUSED';
        case 'UNMARKED':
          return !status && participant.expected_for_absence;
        default:
          return true;
      }
    });
  }

  get pagedParticipants(): ExpectedParticipant[] {
    const start = this.participantPageIndex * this.participantPageSize;
    return this.filteredParticipants.slice(start, start + this.participantPageSize);
  }

  get participantPageCount(): number {
    return Math.max(1, Math.ceil(this.filteredParticipants.length / this.participantPageSize));
  }

  get participantRangeStart(): number {
    return this.filteredParticipants.length ? this.participantPageIndex * this.participantPageSize + 1 : 0;
  }

  get participantRangeEnd(): number {
    return Math.min((this.participantPageIndex + 1) * this.participantPageSize, this.filteredParticipants.length);
  }

  get visibleParticipantPages(): number[] {
    const count = this.participantPageCount;
    const start = Math.max(0, Math.min(this.participantPageIndex - 2, count - 5));
    return Array.from({ length: Math.min(count, 5) }, (_, index) => start + index);
  }

  participantCount(filter: 'ALL' | 'PRESENT' | 'LATE' | 'ABSENT' | 'UNMARKED'): number {
    return this.participants.filter((participant) => {
      const status = participant.attendance?.status;
      switch (filter) {
        case 'PRESENT': return status === 'PRESENT' || status === 'EARLY_DEPARTURE';
        case 'LATE': return status === 'LATE';
        case 'ABSENT': return status === 'ABSENT' || status === 'EXCUSED';
        case 'UNMARKED': return !status && participant.expected_for_absence;
        default: return true;
      }
    }).length;
  }

  setRosterFilter(filter: 'ALL' | 'PRESENT' | 'LATE' | 'ABSENT' | 'UNMARKED'): void {
    this.rosterFilter = filter;
    this.resetParticipantPage();
  }

  resetParticipantPage(): void {
    this.participantPageIndex = 0;
  }

  changeParticipantPage(delta: number): void {
    this.participantPageIndex = Math.max(0, Math.min(this.participantPageCount - 1, this.participantPageIndex + delta));
  }

  goToParticipantPage(page: number): void {
    this.participantPageIndex = Math.max(0, Math.min(this.participantPageCount - 1, page));
  }

  /* ---- Presence formatting / labels ---- */
  get selectedDateLabel(): string {
    return this.capitalize(new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }).format(this.parseDate(this.selectedDate)));
  }

  get selectedDateLongLabel(): string {
    return this.capitalize(new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(this.parseDate(this.selectedDate)));
  }

  formatTime(value: string | null | undefined): string {
    if (!value) return '—';
    return new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(this.parseDate(value));
  }

  formatDateShort(value: string): string {
    return new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(this.parseDate(value));
  }

  formatDateTime(value: string): string {
    return new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
    }).format(this.parseDate(value));
  }

  formatDayNumber(value: string): string {
    return new Intl.DateTimeFormat('fr-FR', { day: '2-digit' }).format(this.parseDate(value));
  }

  formatMonthShort(value: string): string {
    return new Intl.DateTimeFormat('fr-FR', { month: 'short' }).format(this.parseDate(value));
  }

  formatAlertDate(value: string): string {
    return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(this.parseDate(value));
  }

  sessionTimeRange(session: AttendanceSession): string {
    return `${this.formatTime(session.starts_at)} – ${this.formatTime(session.ends_at)}`;
  }

  sessionLocation(session: AttendanceSession): string {
    return session.campus_name || session.church_name || 'Lieu à préciser';
  }

  sessionExpectedSummary(session: AttendanceSession): string {
    return `${session.expected_count} attendu(s) · ${session.present_count} présent(s) · tolérance ${session.tolerance_minutes} min`;
  }

  sessionRate(session: AttendanceSession): number {
    return session.expected_count ? Math.min(100, Math.round(session.present_count * 100 / session.expected_count)) : 0;
  }

  lateCount(): number {
    return this.participants.filter((participant) => participant.attendance?.status === 'LATE').length;
  }

  absentCount(): number {
    return this.participants.filter((participant) => participant.attendance?.status === 'ABSENT').length;
  }

  methodsLabel(methods: string[]): string {
    const labels: Record<string, string> = { MANUAL: 'Manuel', LIST: 'Liste', QR: 'QR', SELF: 'Auto' };
    return methods.length ? methods.map((method) => labels[method] ?? method).join(' · ') : 'Pointage manuel';
  }

  methodLabel(method: string | null | undefined): string {
    if (!method) return '—';
    return ({ MANUAL: 'Manuel', LIST: 'Liste', QR: 'QR', SELF: 'Auto' } as Record<string, string>)[method] ?? method;
  }

  methodIcon(method: string | null | undefined): string {
    if (!method) return '#i-check-square';
    return ({ MANUAL: '#i-user', LIST: '#i-check-square', QR: '#i-spark', SELF: '#i-check-circle' } as Record<string, string>)[method] ?? '#i-check-square';
  }

  sessionPillClass(status: string): string {
    return ({ IN_PROGRESS: 'present', PLANNED: 'new', CLOSED: 'expected', CANCELLED: 'absent' } as Record<string, string>)[status] ?? 'new';
  }

  attendancePillClass(status?: string): string {
    return ({
      PRESENT: 'present',
      EARLY_DEPARTURE: 'present',
      LATE: 'expected',
      ABSENT: 'absent',
      EXCUSED: 'new',
    } as Record<string, string>)[status ?? ''] ?? 'new';
  }

  participantPillClass(participant: ExpectedParticipant): string {
    return this.attendancePillClass(participant.attendance?.status);
  }

  avatarTone(participant: ExpectedParticipant): string {
    return this.avatarToneFromName(`${participant.first_name} ${participant.last_name}`);
  }

  avatarToneFromName(name: string): string {
    const tones = ['green', 'blue', 'orange', 'purple', 'rose', 'teal'];
    const total = [...name].reduce((sum, char) => sum + char.charCodeAt(0), 0);
    return tones[total % tones.length];
  }

  alertInitials(name: string): string {
    const parts = name.trim().split(/\s+/);
    return `${parts[0]?.charAt(0) ?? ''}${parts[1]?.charAt(0) ?? parts[0]?.charAt(1) ?? ''}`.toUpperCase();
  }

  alertTone(alert: AttendanceAlert): string {
    if (alert.status === 'RESOLVED') return 'success';
    return alert.rule_key === 'LOW_ATTENDANCE_RATE' ? 'info' : '';
  }

  alertIcon(alert: AttendanceAlert): string {
    return alert.rule_key === 'LOW_ATTENDANCE_RATE' ? '#i-alert' : '#i-clock';
  }

  alertStatusPillClass(status: string): string {
    return ({ NEW: 'new', SEEN: 'expected', IN_PROGRESS: 'expected', RESOLVED: 'present' } as Record<string, string>)[status] ?? 'new';
  }

  alertTriggerSummary(alert: AttendanceAlert): string {
    const detail = alert.trigger_detail;
    if (alert.rule_key === 'CONSECUTIVE_ABSENCES') {
      return `${detail['count'] ?? '—'} absence(s) consécutive(s) · seuil ${detail['threshold'] ?? '—'}`;
    }
    if (alert.rule_key === 'LOW_ATTENDANCE_RATE') {
      return `Taux ${detail['rate'] ?? '—'} % sur ${detail['observation_weeks'] ?? '—'} semaines · seuil ${detail['threshold'] ?? '—'} %`;
    }
    return 'Signal de suivi pastoral.';
  }

  trackByParticipantId(_index: number, participant: ExpectedParticipant): string {
    return participant.id;
  }

  trackByAlertId(_index: number, alert: AttendanceAlert): string {
    return alert.id;
  }

  private startOfWeek(value: Date): Date {
    const date = new Date(value);
    date.setHours(0, 0, 0, 0);
    const day = date.getDay();
    date.setDate(date.getDate() + (day === 0 ? -6 : 1 - day));
    return date;
  }

  private parseDate(value: string | Date): Date {
    if (value instanceof Date) return value;
    return new Date(value.length === 10 ? `${value}T12:00:00` : value);
  }

  private capitalize(value: string): string {
    return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
  }

  private normalizeText(value: string): string {
    return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr');
  }

  /* ---- Presence interactions ---- */
  selectView(view: 'overview' | 'sessions' | 'reports' | 'alerts'): void {
    this.activeView = view;
    if (view === 'reports') this.loadReport();
    if (view === 'alerts') this.loadAlerts();
  }

  onDateChange(): void {
    if (!this.selectedDate) this.selectedDate = this.dateKey(new Date());
    this.resetParticipantPage();
    const day = this.daySessions;
    const candidate = day.find((session) => session.status === 'IN_PROGRESS')
      ?? day[0]
      ?? this.preferredSession(this.sessions);
    if (candidate) this.selectSession(candidate);
  }

  onStatusFilterChange(): void {
    this.sessionPageIndex = 0;
    this.loadSessions();
  }

  onPageChurchChange(): void {
    this.reportChurchId = this.pageChurchId;
    if (this.pageChurchId) this.policyChurchId = this.pageChurchId;
    this.loadSessions();
    this.loadReport();
  }

  activateSession(session: AttendanceSession): void {
    if (session.status === 'PLANNED') {
      this.transition(session, 'open');
      return;
    }
    if (session.status === 'CLOSED') {
      this.selectSession(session);
      this.selectView('reports');
      return;
    }
    this.selectSession(session);
    if (session.status === 'IN_PROGRESS') this.scrollToPointage();
  }

  heroSessionActionLabel(session: AttendanceSession): string {
    if (session.status === 'PLANNED') return 'Ouvrir le pointage';
    if (session.status === 'IN_PROGRESS') return 'Saisir le pointage';
    if (session.status === 'CLOSED') return 'Voir le rapport';
    return 'Voir le détail';
  }

  openCreateModal(): void {
    if (!this.form.controls['church_id'].value) {
      const churchId = this.pageChurchId || this.churches[0]?.church_id;
      if (churchId) this.form.controls['church_id'].setValue(churchId);
    }
    this.showCreate = true;
    this.showTypeForm = false;
  }

  closeCreateModal(): void {
    this.showCreate = false;
  }

  canCheckInParticipant(participant: ExpectedParticipant): boolean {
    const session = this.selectedSession;
    return !!session
      && session.status === 'IN_PROGRESS'
      && !participant.attendance
      && participant.expected_for_absence
      && this.canListCheckIn(session);
  }

  primaryParticipantAction(participant: ExpectedParticipant): 'CHECKIN' | 'EXCUSE' | 'DETAIL' {
    if (this.canCheckInParticipant(participant)) return 'CHECKIN';
    if (participant.attendance?.status === 'ABSENT') return 'EXCUSE';
    return 'DETAIL';
  }

  primaryParticipantActionLabel(participant: ExpectedParticipant): string {
    const action = this.primaryParticipantAction(participant);
    return action === 'CHECKIN' ? 'Pointer' : action === 'EXCUSE' ? 'Justifier' : 'Détail';
  }

  participantPrimaryAction(participant: ExpectedParticipant): void {
    switch (this.primaryParticipantAction(participant)) {
      case 'CHECKIN':
        this.checkInParticipant(participant);
        break;
      case 'EXCUSE':
        this.excuseParticipant(participant);
        break;
      default:
        this.openParticipantModal(participant);
    }
  }

  checkInParticipant(participant: ExpectedParticipant): void {
    if (!this.selectedSession) return;
    this.checkIn(this.selectedSession, participant);
  }

  excuseParticipant(participant: ExpectedParticipant): void {
    this.submitExcuse(participant);
  }

  earlyDepartureParticipant(participant: ExpectedParticipant): void {
    this.earlyDeparture(participant);
  }

  correctParticipant(participant: ExpectedParticipant): void {
    this.correctAttendance(participant);
  }

  removeExpectedParticipant(participant: ExpectedParticipant): void {
    if (!this.selectedSession) return;
    this.removeExpected(this.selectedSession, participant);
  }

  openParticipantModal(participant: ExpectedParticipant): void {
    this.activeParticipant = participant;
    this.participantModalOpen = true;
    this.memberHistory = [];
    if (participant.member_id) this.loadMemberHistory(participant);
  }

  closeParticipantModal(): void {
    this.participantModalOpen = false;
    this.activeParticipant = null;
  }

  focusUnmarked(): void {
    this.rosterFilter = 'UNMARKED';
    this.resetParticipantPage();
    const count = this.participantCount('UNMARKED');
    this.successMessage = count
      ? `${count} participant(s) non pointé(s) affiché(s).`
      : 'Tous les participants attendus sont pointés.';
    this.scrollToPointage();
  }

  exportCsv(): void {
    const rows: string[][] = [];
    let filename = '';
    if (this.selectedSession && this.filteredParticipants.length) {
      rows.push(['Prénom', 'Nom', 'Profil', 'Statut', 'Arrivée', 'Méthode']);
      for (const participant of this.filteredParticipants) {
        rows.push([
          participant.first_name,
          participant.last_name,
          participant.is_visitor ? 'Visiteur' : 'Membre',
          participant.attendance ? this.attendanceLabel(participant.attendance.status) : 'Non pointé',
          participant.attendance?.checked_in_at ? this.formatDateTime(participant.attendance.checked_in_at) : '',
          participant.attendance?.method ? this.methodLabel(participant.attendance.method) : '',
        ]);
      }
      filename = `presences-${this.normalizeText(this.selectedSession.title).replace(/[^a-z0-9]+/g, '-')}-${this.selectedDate}.csv`;
    } else if (this.sessions.length) {
      rows.push(['Séance', 'Type', 'Lieu', 'Début', 'Statut', 'Attendus', 'Présents', 'Taux']);
      for (const session of this.filteredSessions) {
        rows.push([
          session.title,
          session.session_type_name || 'Séance ponctuelle',
          this.sessionLocation(session),
          this.formatDateTime(session.starts_at),
          this.statusLabel(session.status),
          String(session.expected_count),
          String(session.present_count),
          `${this.sessionRate(session)} %`,
        ]);
      }
      filename = `seances-presence-${this.selectedDate}.csv`;
    } else {
      this.errorMessage = 'Aucune donnée à exporter.';
      this.successMessage = '';
      return;
    }
    const csv = rows.map((row) => row.map((cell) => this.csvCell(cell)).join(';')).join('\r\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    this.errorMessage = '';
    this.successMessage = `${rows.length - 1} ligne(s) exportée(s).`;
  }

  private csvCell(value: string): string {
    return `"${value.replace(/"/g, '""')}"`;
  }

  scrollToPointage(): void {
    setTimeout(() => document.getElementById('pointage-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0);
  }

  private refreshSelected(session: AttendanceSession): void {
    this.selectedSession = session;
    this.selectedDate = this.dateKey(new Date(session.starts_at));
    this.loadSessions();
  }

  /* ---- Session dense table getters ---- */
  get filteredSessions(): AttendanceSession[] {
    const direction = this.sessionSortDirection === 'asc' ? 1 : -1;
    return [...this.sessions].sort((a, b) => this.sessionSortValue(a).localeCompare(this.sessionSortValue(b), 'fr', { sensitivity: 'base' }) * direction);
  }
  get pagedSessions(): AttendanceSession[] {
    const start = this.sessionPageIndex * this.sessionPageSize;
    return this.filteredSessions.slice(start, start + this.sessionPageSize);
  }
  get sessionPageCount(): number { return Math.max(1, Math.ceil(this.filteredSessions.length / this.sessionPageSize)); }
  get sessionRangeStart(): number { return this.filteredSessions.length ? this.sessionPageIndex * this.sessionPageSize + 1 : 0; }
  get sessionRangeEnd(): number { return Math.min((this.sessionPageIndex + 1) * this.sessionPageSize, this.filteredSessions.length); }
  get visibleSessionPages(): number[] { return Array.from({ length: Math.min(this.sessionPageCount, 5) }, (_, index) => index); }
  get allSessionsVisibleSelected(): boolean { return this.pagedSessions.length > 0 && this.pagedSessions.every((session) => this.selectedSessionIds.has(session.id)); }
  private sessionSortValue(session: AttendanceSession): string {
    switch (this.sessionSortField) {
      case 'type': return session.session_type_name ?? '';
      case 'location': return session.church_name ?? session.campus_name ?? '';
      case 'starts_at': return session.starts_at;
      case 'status': return this.statusLabel(session.status);
      default: return session.title ?? '';
    }
  }
  toggleSessionSelection(id: string, event: Event): void {
    if ((event.target as HTMLInputElement).checked) this.selectedSessionIds.add(id); else this.selectedSessionIds.delete(id);
  }
  toggleVisibleSessionSelection(event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    const ids = this.pagedSessions.map((session) => session.id);
    this.selectedSessionIds = new Set([...this.selectedSessionIds].filter((id) => !ids.includes(id)));
    if (checked) ids.forEach((id) => this.selectedSessionIds.add(id));
  }
  sortBySession(field: 'title' | 'type' | 'location' | 'starts_at' | 'status'): void {
    if (this.sessionSortField === field) this.sessionSortDirection = this.sessionSortDirection === 'asc' ? 'desc' : 'asc';
    else { this.sessionSortField = field; this.sessionSortDirection = 'asc'; }
    this.sessionPageIndex = 0;
  }
  changeSessionPage(delta: number): void { this.sessionPageIndex = Math.max(0, Math.min(this.sessionPageCount - 1, this.sessionPageIndex + delta)); }
  goToSessionPage(page: number): void { this.sessionPageIndex = Math.max(0, Math.min(this.sessionPageCount - 1, page)); }
  resetSessionFilters(): void { this.statusFilter = ''; this.sessionPageIndex = 0; this.loadSessions(); }
  trackBySessionId(_index: number, session: AttendanceSession): string { return session.id; }
  toggleMenu(id: string, event: Event): void {
    event.stopPropagation();
    if (this.openMenuId === id) { this.openMenuId = null; return; }
    const trigger = event.currentTarget as HTMLElement;
    const rect = trigger.getBoundingClientRect();
    const width = 232;
    const estimatedHeight = 200;
    const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
    const top = rect.bottom + 6 + estimatedHeight > window.innerHeight
      ? Math.max(8, rect.top - estimatedHeight - 6)
      : rect.bottom + 6;
    this.menuPosition = { top, left };
    this.openMenuId = id;
  }
  @HostListener('window:scroll')
  closeMenuOnScroll(): void { this.openMenuId = null; }
  @HostListener('window:resize')
  closeMenuOnResize(): void { this.openMenuId = null; }
  @HostListener('document:click', ['$event'])
  closeMenuOnDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement | null;
    if (!target?.closest('.context-wrap')) this.openMenuId = null;
  }

  private showError(error: { error?: { detail?: string; [key: string]: unknown } }): void {
    const data = error?.error;
    const message = data?.detail ?? Object.values(data ?? {}).find((value) => typeof value === 'string');
    this.errorMessage = typeof message === 'string' ? message : 'Une erreur empêche de terminer cette opération.';
    this.successMessage = '';
  }

  private toLocalInput(value: Date): string {
    const local = new Date(value.getTime() - value.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 16);
  }

  private dateKey(value: Date): string {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  }

  private policyValues(policy: AttendancePolicy): Omit<AttendancePolicy, 'id' | 'church'> {
    return {
      consecutive_absences: policy.consecutive_absences,
      minimum_attendance_rate: Number(policy.minimum_attendance_rate),
      observation_weeks: policy.observation_weeks,
      evaluation_frequency: policy.evaluation_frequency,
      count_excused_absences: policy.count_excused_absences,
    };
  }

  private replaceAlert(alert: AttendanceAlert): void {
    this.alerts = this.alerts.map((item) => item.id === alert.id ? alert : item);
    this.successMessage = 'Alerte mise à jour.';
  }
}
