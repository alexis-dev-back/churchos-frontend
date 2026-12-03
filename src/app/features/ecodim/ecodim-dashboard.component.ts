import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import {
  EcodimChild,
  EcodimClass,
  EcodimContext,
  EcodimDashboard,
  EcodimFamily,
  EcodimMember,
  EcodimPage,
  EcodimStaffAssignment,
} from '../../core/models/ecodim';
import { EcodimService } from '../../core/services/ecodim.service';

export type EcodimTab = 'overview' | 'attendance' | 'children' | 'classes' | 'staff';

interface AgeLegendItem {
  label: string;
  count: number;
  colorClass: string;
  color: string;
}

@Component({
  selector: 'app-ecodim-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './ecodim-dashboard.component.html',
})
export class EcodimDashboardComponent implements OnInit, OnDestroy {
  context: EcodimContext | null = null;
  dashboard: EcodimDashboard | null = null;
  childrenPage: EcodimPage<EcodimChild> | null = null;
  classes: EcodimClass[] = [];
  staff: EcodimStaffAssignment[] = [];
  members: EcodimMember[] = [];
  families: EcodimFamily[] = [];
  selectedChurchId = '';
  selectedTab: EcodimTab = 'overview';
  search = '';
  overviewSearch = '';
  familySearch = '';
  familyOptionsOpen = false;
  page = 1;
  loading = true;
  saving = false;
  showChildForm = false;
  showClassForm = false;
  showStaffForm = false;
  showSessionForm = false;
  errorMessage = '';
  toastMessage = '';
  toastKind: 'success' | 'error' = 'success';
  toastVisible = false;
  childForm = { first_name: '', last_name: '', date_of_birth: '', gender: '', member: '', family: '' };
  classForm = { name: '', level: '', minimum_age: '', maximum_age: '', capacity: '' };
  sessionForm = { title: '', starts_at: '', ends_at: '', location: '', ecodim_class: '' };
  staffForm = { member: '', role: 'CHECK_IN' as EcodimStaffAssignment['role'] };
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private ecodimService: EcodimService, private router: Router) {}

  ngOnInit(): void {
    this.ecodimService.getContext().subscribe({
      next: (context) => {
        this.context = context;
        this.selectedChurchId = context.default_church_id ?? context.churches[0]?.church_id ?? '';
        if (!this.selectedChurchId) {
          this.errorMessage = 'Aucune église ECODIM ne vous est accessible.';
          this.loading = false;
          return;
        }
        this.loadMembers();
        this.loadFamilies();
        this.loadDashboard();
      },
      error: (error: HttpErrorResponse) => {
        this.loading = false;
        this.handleError(error);
      },
    });
  }

  ngOnDestroy(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
    }
  }

  get selectedChurchName(): string {
    return this.context?.churches.find((church) => church.church_id === this.selectedChurchId)?.name ?? '';
  }

  get hasMultipleChurches(): boolean {
    return (this.context?.churches.length ?? 0) > 1;
  }

  get todayLabel(): string {
    const label = new Intl.DateTimeFormat('fr-FR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(new Date());
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  get activeChildren(): number {
    return this.dashboard?.summary.active_children ?? 0;
  }

  get activeClasses(): number {
    return this.dashboard?.summary.active_classes ?? 0;
  }

  get responsibles(): number {
    return this.dashboard?.summary.responsibles ?? 0;
  }

  get upcomingSessions(): number {
    return this.dashboard?.summary.upcoming_sessions ?? 0;
  }

  get newThisMonth(): number {
    return this.dashboard?.summary.new_children_this_month ?? 0;
  }

  get recentChildren(): EcodimChild[] {
    return this.dashboard?.recent_children ?? [];
  }

  get filteredRecentChildren(): EcodimChild[] {
    const query = this.overviewSearch.trim().toLocaleLowerCase('fr-FR');
    if (!query) {
      return this.recentChildren;
    }
    return this.recentChildren.filter((child) =>
      `${child.first_name} ${child.last_name} ${child.reference} ${child.current_class_name ?? ''}`
        .toLocaleLowerCase('fr-FR')
        .includes(query),
    );
  }

  get securityIssueCount(): number {
    return this.recentChildren.filter((child) => !child.current_class_id || !child.primary_guardian_name).length;
  }

  get childrenWithClassCount(): number {
    return this.recentChildren.filter((child) => !!child.current_class_id).length;
  }

  get heroClassCoverage(): number {
    if (!this.recentChildren.length) {
      return 0;
    }
    return Math.round(this.childrenWithClassCount / this.recentChildren.length * 100);
  }

  get classOccupancy(): number {
    const withCapacity = (this.dashboard?.classes ?? []).filter((group) => !!group.capacity);
    const capacity = withCapacity.reduce((sum, group) => sum + (group.capacity ?? 0), 0);
    if (!capacity) {
      return 0;
    }
    const enrolled = withCapacity.reduce((sum, group) => sum + (group.active_children_count ?? 0), 0);
    return Math.min(100, Math.round(enrolled / capacity * 100));
  }

  get teamRoles(): Array<{ label: string; count: number; tone: string }> {
    const active = this.staff.filter((assignment) => assignment.is_active);
    return [
      { label: 'Accueil', count: active.filter((item) => item.role === 'CHECK_IN').length, tone: '' },
      { label: 'Animation', count: active.filter((item) => item.role === 'DIRECTOR').length, tone: 'orange' },
      { label: 'Sécurité', count: active.filter((item) => item.role === 'CHILD_SAFETY').length, tone: 'blue' },
    ];
  }

  get activeStaffCount(): number {
    return this.staff.filter((assignment) => assignment.is_active).length;
  }

  get staffPreview(): EcodimStaffAssignment[] {
    return this.staff.filter((assignment) => assignment.is_active).slice(0, 2);
  }

  get ageLegend(): AgeLegendItem[] {
    const entries = [
      { label: '3–5 ans', key: '3-5' as const, colorClass: '', color: '#2A8768' },
      { label: '6–11 ans', key: '6-11' as const, colorClass: 'orange', color: '#E87722' },
      { label: '12–14 ans', key: '12-14' as const, colorClass: 'purple', color: '#7B5AD6' },
      { label: '15–17 ans', key: '15-17' as const, colorClass: 'blue', color: '#2E6FAE' },
      { label: 'Autres / non renseigné', key: 'other' as const, colorClass: 'rose', color: '#CF5C86' },
    ];
    return entries.map((entry) => {
      const count = (this.dashboard?.age_distribution ?? [])
        .filter((item) => entry.key === 'other' ? item.label === 'other' || item.label === 'unknown' : item.label === entry.key)
        .reduce((sum, item) => sum + item.count, 0);
      return { label: entry.label, count, colorClass: entry.colorClass, color: entry.color };
    });
  }

  get ageDonutBackground(): string {
    const total = this.ageLegend.reduce((sum, item) => sum + item.count, 0);
    if (!total) {
      return '#EDF2EF';
    }
    let offset = 0;
    const segments = this.ageLegend.map((item) => {
      const start = offset;
      offset += item.count / total * 100;
      return `${item.color} ${start}% ${offset}%`;
    });
    return `conic-gradient(${segments.join(', ')})`;
  }

  get filteredFamilies(): EcodimFamily[] {
    const query = this.familySearch.trim().toLocaleLowerCase('fr-FR');
    return query
      ? this.families.filter((family) => family.name.toLocaleLowerCase('fr-FR').includes(query))
      : this.families;
  }

  get totalPages(): number {
    if (!this.childrenPage || !this.childrenPage.results.length) {
      return 1;
    }
    return Math.max(1, Math.ceil(this.childrenPage.count / this.childrenPage.results.length));
  }

  setTab(tab: EcodimTab): void {
    this.selectedTab = tab;
    this.errorMessage = '';
    this.closeEcodimModals();
    if (tab === 'children') {
      this.page = 1;
      this.loadChildren();
    } else if (tab === 'classes') {
      this.loadClasses();
    } else if (tab === 'staff') {
      this.loadStaff();
    } else if (tab === 'attendance') {
      this.scrollToSection('attendance');
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  openAttendance(): void {
    this.setTab('attendance');
  }

  onChurchChange(): void {
    this.dashboard = null;
    this.childrenPage = null;
    this.classes = [];
    this.staff = [];
    this.members = [];
    this.families = [];
    this.search = '';
    this.overviewSearch = '';
    this.selectedTab = 'overview';
    this.loadMembers();
    this.loadFamilies();
    this.loadDashboard();
    this.notify(`Données ECODIM chargées pour ${this.selectedChurchName}.`, 'success');
  }

  loadMembers(): void {
    if (!this.selectedChurchId) {
      return;
    }
    this.ecodimService.getLinkableMembers(this.selectedChurchId).subscribe({
      next: (members) => this.members = members,
      error: (error: HttpErrorResponse) => this.handleError(error),
    });
  }

  loadFamilies(): void {
    if (!this.selectedChurchId) {
      return;
    }
    this.ecodimService.getLinkableFamilies(this.selectedChurchId).subscribe({
      next: (families) => this.families = families,
      error: (error: HttpErrorResponse) => this.handleError(error),
    });
  }

  loadDashboard(): void {
    if (!this.selectedChurchId) {
      return;
    }
    this.loading = true;
    this.errorMessage = '';
    this.ecodimService.getDashboard(this.selectedChurchId).subscribe({
      next: (dashboard) => {
        this.dashboard = dashboard;
        this.loading = false;
        this.loadStaff(true);
      },
      error: (error: HttpErrorResponse) => {
        this.loading = false;
        this.handleError(error);
      },
    });
  }

  loadChildren(): void {
    if (!this.selectedChurchId) {
      return;
    }
    this.loading = true;
    this.ecodimService.getChildren(this.selectedChurchId, this.page, this.search).subscribe({
      next: (page) => {
        this.childrenPage = page;
        this.loading = false;
      },
      error: (error: HttpErrorResponse) => {
        this.loading = false;
        this.handleError(error);
      },
    });
  }

  loadClasses(): void {
    if (!this.selectedChurchId) {
      return;
    }
    this.loading = true;
    this.ecodimService.getClasses(this.selectedChurchId).subscribe({
      next: (classes) => {
        this.classes = classes;
        this.loading = false;
      },
      error: (error: HttpErrorResponse) => {
        this.loading = false;
        this.handleError(error);
      },
    });
  }

  loadStaff(silent = false): void {
    if (!this.selectedChurchId) {
      return;
    }
    if (!silent) {
      this.loading = true;
    }
    this.ecodimService.getStaff(this.selectedChurchId).subscribe({
      next: (staff) => {
        this.staff = staff;
        if (!silent) {
          this.loading = false;
        }
      },
      error: (error: HttpErrorResponse) => {
        if (!silent) {
          this.loading = false;
          this.handleError(error);
        }
      },
    });
  }

  openChild(child: EcodimChild): void {
    void this.router.navigate(['/ecodim/children', child.id]);
  }

  openChildForm(): void {
    this.showChildForm = true;
    this.errorMessage = '';
  }

  openClassForm(): void {
    this.showClassForm = true;
    this.errorMessage = '';
  }

  openSessionForm(): void {
    this.showSessionForm = true;
    this.errorMessage = '';
  }

  openStaffForm(): void {
    this.showStaffForm = true;
    this.errorMessage = '';
  }

  closeEcodimModals(): void {
    this.showChildForm = false;
    this.showClassForm = false;
    this.showStaffForm = false;
    this.showSessionForm = false;
  }

  selectFamily(family: EcodimFamily | null): void {
    this.childForm.family = family?.id ?? '';
    this.familySearch = family?.name ?? '';
    this.familyOptionsOpen = false;
  }

  searchFamilyNames(query: string): void {
    this.familySearch = query;
    this.childForm.family = '';
    this.familyOptionsOpen = true;
  }

  submitStaff(): void {
    if (!this.selectedChurchId || !this.staffForm.member || this.saving) {
      return;
    }
    this.saving = true;
    this.errorMessage = '';
    this.ecodimService.assignStaff(this.selectedChurchId, this.staffForm.member, this.staffForm.role).subscribe({
      next: () => {
        this.saving = false;
        this.showStaffForm = false;
        this.staffForm = { member: '', role: 'CHECK_IN' };
        this.notify('Le membre a été affecté à l’équipe ECODIM.', 'success');
        this.loadStaff();
      },
      error: (error: HttpErrorResponse) => {
        this.saving = false;
        this.handleError(error);
      },
    });
  }

  toggleStaff(assignment: EcodimStaffAssignment): void {
    this.ecodimService.updateStaff(assignment.id, !assignment.is_active).subscribe({
      next: () => {
        this.notify(
          assignment.is_active ? 'L’affectation a été désactivée.' : 'L’affectation a été réactivée.',
          'success',
        );
        this.loadStaff(true);
      },
      error: (error: HttpErrorResponse) => this.handleError(error),
    });
  }

  submitChild(): void {
    if (!this.selectedChurchId || this.saving) {
      return;
    }
    this.saving = true;
    this.errorMessage = '';
    this.ecodimService.createChild({
      church_id: this.selectedChurchId,
      first_name: this.childForm.first_name.trim(),
      last_name: this.childForm.last_name.trim(),
      date_of_birth: this.childForm.date_of_birth || null,
      gender: this.childForm.gender,
      member: this.childForm.member || null,
      family: this.childForm.family || null,
    }).subscribe({
      next: () => {
        this.saving = false;
        this.showChildForm = false;
        this.childForm = { first_name: '', last_name: '', date_of_birth: '', gender: '', member: '', family: '' };
        this.familySearch = '';
        this.familyOptionsOpen = false;
        this.notify('Le dossier de l’enfant a été créé.', 'success');
        this.loadDashboard();
        if (this.selectedTab === 'children') {
          this.loadChildren();
        }
      },
      error: (error: HttpErrorResponse) => {
        this.saving = false;
        this.handleError(error);
      },
    });
  }

  submitClass(): void {
    if (!this.selectedChurchId || this.saving) {
      return;
    }
    this.saving = true;
    this.errorMessage = '';
    this.ecodimService.createClass({
      church_id: this.selectedChurchId,
      name: this.classForm.name.trim(),
      level: this.classForm.level.trim(),
      minimum_age: this.classForm.minimum_age ? Number(this.classForm.minimum_age) : null,
      maximum_age: this.classForm.maximum_age ? Number(this.classForm.maximum_age) : null,
      capacity: this.classForm.capacity ? Number(this.classForm.capacity) : null,
    }).subscribe({
      next: () => {
        this.saving = false;
        this.showClassForm = false;
        this.classForm = { name: '', level: '', minimum_age: '', maximum_age: '', capacity: '' };
        this.notify('La classe a été créée.', 'success');
        this.loadDashboard();
        if (this.selectedTab === 'classes') {
          this.loadClasses();
        }
      },
      error: (error: HttpErrorResponse) => {
        this.saving = false;
        this.handleError(error);
      },
    });
  }

  submitSession(): void {
    if (!this.selectedChurchId || this.saving) {
      return;
    }
    this.saving = true;
    this.errorMessage = '';
    this.ecodimService.createSession({
      church_id: this.selectedChurchId,
      title: this.sessionForm.title.trim(),
      starts_at: this.sessionForm.starts_at,
      ends_at: this.sessionForm.ends_at,
      location: this.sessionForm.location.trim(),
      ecodim_class: this.sessionForm.ecodim_class || null,
    }).subscribe({
      next: () => {
        this.saving = false;
        this.showSessionForm = false;
        this.sessionForm = { title: '', starts_at: '', ends_at: '', location: '', ecodim_class: '' };
        this.notify('La séance a été programmée.', 'success');
        this.loadDashboard();
      },
      error: (error: HttpErrorResponse) => {
        this.saving = false;
        this.handleError(error);
      },
    });
  }

  searchChildren(): void {
    this.page = 1;
    this.loadChildren();
  }

  searchDashboardChildren(): void {
    this.search = this.overviewSearch;
    this.page = 1;
    this.selectedTab = 'children';
    this.loadChildren();
  }

  changePage(delta: number): void {
    const nextPage = this.page + delta;
    if (nextPage < 1 || (this.childrenPage && !this.childrenPage.next && delta > 0)) {
      return;
    }
    this.page = nextPage;
    this.loadChildren();
  }

  classAccent(index: number): string {
    return ['', 'orange', 'purple', 'blue', 'rose', 'teal'][index % 6];
  }

  avatarClass(index: number): string {
    return ['green', 'orange', 'blue', 'rose', 'purple', 'teal'][index % 6];
  }

  initials(firstName: string, lastName: string): string {
    return `${firstName?.charAt(0) ?? ''}${lastName?.charAt(0) ?? ''}`.toLocaleUpperCase('fr-FR');
  }

  staffInitials(assignment: EcodimStaffAssignment): string {
    const words = assignment.member_name.split(/\s+/).filter(Boolean);
    return words.slice(0, 2).map((word) => word.charAt(0)).join('').toLocaleUpperCase('fr-FR');
  }

  classAgeLabel(group: EcodimClass): string {
    if (group.minimum_age !== null && group.maximum_age !== null) {
      return `${group.minimum_age}–${group.maximum_age} ans`;
    }
    if (group.minimum_age !== null) {
      return `Dès ${group.minimum_age} ans`;
    }
    if (group.maximum_age !== null) {
      return `Jusqu’à ${group.maximum_age} ans`;
    }
    return group.level || 'Tous âges';
  }

  classMeta(group: EcodimClass): string {
    const base = this.classAgeLabel(group);
    return group.description ? `${base} · ${group.description}` : base;
  }

  classCountLabel(group: EcodimClass): string {
    const count = group.active_children_count ?? 0;
    return group.capacity ? `${count}/${group.capacity}` : `${count}`;
  }

  classPercent(group: EcodimClass): number {
    if (!group.capacity) {
      return 0;
    }
    return Math.min(100, Math.round((group.active_children_count ?? 0) / group.capacity * 100));
  }

  isClassFull(group: EcodimClass): boolean {
    return !!group.capacity && (group.active_children_count ?? 0) >= group.capacity;
  }

  classTeamNote(): string {
    const active = this.staff.filter((assignment) => assignment.is_active).slice(0, 2);
    return active.length ? active.map((assignment) => assignment.member_name).join(' · ') : 'Responsable à affecter';
  }

  childStatusLabel(child: EcodimChild): string {
    if (child.status !== 'ACTIVE') {
      return child.status === 'INACTIVE' ? 'Inactif' : 'Archivé';
    }
    const created = new Date(child.created_at);
    const days = (Date.now() - created.getTime()) / 86400000;
    return days <= 30 ? 'Nouveau' : 'Actif';
  }

  childStatusClass(child: EcodimChild): string {
    if (child.status !== 'ACTIVE') {
      return 'absent';
    }
    const created = new Date(child.created_at);
    const days = (Date.now() - created.getTime()) / 86400000;
    return days <= 30 ? 'new' : 'present';
  }

  ageLabel(child: EcodimChild): string {
    return child.age === null ? 'Âge non renseigné' : `${child.age} ans`;
  }

  genderLabel(child: EcodimChild): string {
    if (child.gender === 'F') return 'Féminin';
    if (child.gender === 'M') return 'Masculin';
    return 'Non renseigné';
  }

  roleLabel(role: EcodimStaffAssignment['role']): string {
    if (role === 'DIRECTOR') return 'Direction ECODIM';
    if (role === 'CHILD_SAFETY') return 'Sécurité des enfants';
    return 'Pointage';
  }

  trackByChildId(_: number, child: EcodimChild): string {
    return child.id;
  }

  trackByClassId(_: number, group: EcodimClass): string {
    return group.id;
  }

  trackByStaffId(_: number, assignment: EcodimStaffAssignment): string {
    return assignment.id;
  }

  trackByIndex(index: number): number {
    return index;
  }

  private scrollToSection(id: string): void {
    setTimeout(() => {
      const section = document.getElementById(id);
      section?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  }

  private notify(message: string, kind: 'success' | 'error'): void {
    this.toastMessage = message;
    this.toastKind = kind;
    this.toastVisible = true;
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
    }
    this.toastTimer = setTimeout(() => {
      this.toastVisible = false;
    }, 4200);
  }

  private handleError(error: HttpErrorResponse): void {
    const detail = error.error?.detail;
    const fieldError = error.error && typeof error.error === 'object'
      ? Object.values(error.error).flat().find((value) => typeof value === 'string')
      : null;
    const message = typeof detail === 'string'
      ? detail
      : typeof fieldError === 'string'
        ? fieldError
        : 'Une erreur est survenue lors du chargement des données ECODIM.';
    this.errorMessage = message;
    this.notify(message, 'error');
  }
}
