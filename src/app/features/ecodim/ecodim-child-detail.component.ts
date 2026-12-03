import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  EcodimChild,
  EcodimChildDetail,
  EcodimClass,
  EcodimContext,
  EcodimFamily,
  EcodimGuardian,
  EcodimMember,
  EcodimPickupAuthorization,
} from '../../core/models/ecodim';
import { EcodimService } from '../../core/services/ecodim.service';
import { ShellContextService } from '../../core/services/shell-context.service';

type ChildTab = 'overview' | 'attendance' | 'security' | 'contacts' | 'documents' | 'notes';

interface ChildAlert {
  tone: string;
  icon: string;
  title: string;
  detail: string;
}

@Component({
  selector: 'app-ecodim-child-detail',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './ecodim-child-detail.component.html',
})
export class EcodimChildDetailComponent implements OnInit, OnDestroy {
  child: EcodimChildDetail | null = null;
  context: EcodimContext | null = null;
  members: EcodimMember[] = [];
  families: EcodimFamily[] = [];
  classes: EcodimClass[] = [];
  selectedTab: ChildTab = 'overview';
  selectedClassId = '';
  selectedAuthorizationId = '';
  pendingRevokeId = '';
  handoffNote = '';
  loading = true;
  saving = false;
  errorMessage = '';
  showEditForm = false;
  showClassForm = false;
  showGuardianForm = false;
  showAuthForm = false;
  showPickupModal = false;
  toastMessage = '';
  toastKind: 'success' | 'error' = 'success';
  toastVisible = false;
  editForm = {
    first_name: '',
    last_name: '',
    date_of_birth: '',
    gender: '',
    status: 'ACTIVE' as EcodimChild['status'],
    member: '',
    family: '',
  };
  guardianForm = {
    name: '',
    phone: '',
    relationship: '',
    is_legal_guardian: true,
    is_primary_contact: false,
    member: '',
  };
  authForm = { name: '', phone: '', relationship: '', valid_until: '', member: '' };
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private route: ActivatedRoute,
    private ecodimService: EcodimService,
    private shellContext: ShellContextService,
  ) {}

  ngOnInit(): void {
    this.ecodimService.getContext().subscribe({
      next: (context) => {
        this.context = context;
        if (context.can_manage && this.child) {
          this.loadChurchOptions(this.child.church_id);
        }
      },
      error: (error: HttpErrorResponse) => this.setError(error, 'Impossible de vérifier les droits de modification.'),
    });

    const childId = this.route.snapshot.paramMap.get('id');
    if (!childId) {
      this.loading = false;
      this.errorMessage = 'Le dossier demandé est introuvable.';
      return;
    }

    this.ecodimService.getChild(childId).subscribe({
      next: (child) => {
        this.applyChild(child);
        this.loading = false;
        if (this.context?.can_manage) {
          this.loadChurchOptions(child.church_id);
        }
      },
      error: (error: HttpErrorResponse) => {
        this.loading = false;
        this.setError(error, 'Le dossier de cet enfant n’a pas pu être chargé.');
      },
    });
  }

  ngOnDestroy(): void {
    this.shellContext.clearDetailLabel();
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
    }
  }

  get fullName(): string {
    return this.child ? `${this.child.first_name} ${this.child.last_name}` : 'Dossier enfant';
  }

  get initials(): string {
    return this.child ? `${this.child.first_name.charAt(0)}${this.child.last_name.charAt(0)}`.toLocaleUpperCase('fr-FR') : '—';
  }

  get ageLabel(): string {
    return this.child?.age === null || this.child?.age === undefined ? 'Âge non renseigné' : `${this.child.age} ans`;
  }

  get genderLabel(): string {
    if (this.child?.gender === 'F') return 'Féminin';
    if (this.child?.gender === 'M') return 'Masculin';
    return 'Non renseigné';
  }

  get churchName(): string {
    return this.context?.churches.find((church) => church.church_id === this.child?.church_id)?.name ?? 'Église active';
  }

  get currentClass(): EcodimClass | null {
    if (!this.child) return null;
    return this.classes.find((group) => group.id === this.child?.current_class_id) ?? null;
  }

  get className(): string {
    return this.currentClass?.name || this.child?.current_class_name || 'Aucune classe affectée';
  }

  get classMeta(): string {
    if (!this.currentClass) return 'Aucune classe affectée';
    const group = this.currentClass;
    const age = group.minimum_age !== null && group.maximum_age !== null
      ? `${group.minimum_age}–${group.maximum_age} ans`
      : group.level || 'Tous âges';
    return group.description ? `${age} · ${group.description}` : age;
  }

  get primaryGuardian(): EcodimGuardian | null {
    return this.child?.guardians.find((guardian) => guardian.is_primary_contact)
      ?? this.child?.guardians.find((guardian) => guardian.is_legal_guardian)
      ?? this.child?.guardians[0]
      ?? null;
  }

  get familyLabel(): string {
    return this.child?.family_name || 'Aucune famille liée';
  }

  get memberLabel(): string {
    return this.child?.member ? 'Profil membre lié' : 'Aucun profil lié';
  }

  get guardianCount(): number {
    return this.child?.guardians.length ?? 0;
  }

  get legalGuardianCount(): number {
    return this.child?.guardians.filter((guardian) => guardian.is_legal_guardian).length ?? 0;
  }

  get authorizations(): EcodimPickupAuthorization[] {
    return this.child?.pickup_authorizations ?? [];
  }

  get validAuthorizations(): EcodimPickupAuthorization[] {
    return this.authorizations.filter((authorization) => this.isAuthorizationValid(authorization));
  }

  get expiringAuthorizations(): EcodimPickupAuthorization[] {
    return this.authorizations.filter((authorization) => this.isExpiringSoon(authorization));
  }

  get handoffs(): EcodimChildDetail['handoffs'] {
    return [...(this.child?.handoffs ?? [])].sort((a, b) => b.handed_off_at.localeCompare(a.handed_off_at));
  }

  get lastHandoff(): EcodimChildDetail['handoffs'][number] | null {
    return this.handoffs[0] ?? null;
  }

  get todayHandoffs(): EcodimChildDetail['handoffs'] {
    if (!this.child) return [];
    const today = this.todayIso();
    return this.handoffs.filter((handoff) => handoff.handed_off_at.slice(0, 10) === today);
  }

  get handoffsThisMonth(): number {
    if (!this.child) return 0;
    const now = new Date();
    return this.handoffs.filter((handoff) => {
      const date = new Date(handoff.handed_off_at);
      return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth();
    }).length;
  }

  get lastHandoffLabel(): string {
    return this.lastHandoff ? this.formatDate(this.lastHandoff.handed_off_at) : 'Aucune remise';
  }

  get completionPercent(): number {
    const criteria = this.completionCriteria;
    if (!criteria.length) return 0;
    return Math.round(criteria.filter(Boolean).length / criteria.length * 100);
  }

  get completionMissing(): number {
    return this.completionCriteria.filter((item) => !item).length;
  }

  get todayLabel(): string {
    const label = new Intl.DateTimeFormat('fr-FR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
    }).format(new Date());
    return label.charAt(0).toUpperCase() + label.slice(1);
  }

  get isPresentToday(): boolean {
    return this.todayHandoffs.length > 0;
  }

  get todayStatusLabel(): string {
    return this.isPresentToday ? 'Remis aujourd’hui' : 'En suivi';
  }

  get todayTimeLabel(): string {
    const handoff = this.todayHandoffs[0];
    return handoff
      ? new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(new Date(handoff.handed_off_at))
      : 'Aucune remise';
  }

  get pickupCode(): string {
    const reference = this.child?.reference ?? '';
    const digits = reference.replace(/\D/g, '').slice(-2).padStart(2, '0');
    const firstName = this.child?.first_name?.charAt(0) ?? 'E';
    const lastName = this.child?.last_name?.charAt(0) ?? 'C';
    return `${lastName}${firstName}-${digits}`.toLocaleUpperCase('fr-FR');
  }

  get alerts(): ChildAlert[] {
    const items: ChildAlert[] = [];
    if (this.expiringAuthorizations.length) {
      items.push({
        tone: '',
        icon: 'i-clock',
        title: `${this.expiringAuthorizations.length} autorisation(s) expire(nt) bientôt`,
        detail: `${this.expiringAuthorizations.map((authorization) => authorization.name).join(', ')} · ${this.expiringAuthorizations[0].valid_until ? this.formatDate(this.expiringAuthorizations[0].valid_until) : 'date à confirmer'}`,
      });
    }
    if (!this.validAuthorizations.length) {
      items.push({
        tone: 'info',
        icon: 'i-alert',
        title: 'Aucune autorisation de récupération active',
        detail: 'Ajoutez une personne autorisée avant la prochaine remise.',
      });
    }
    if (!this.guardianCount) {
      items.push({
        tone: 'info',
        icon: 'i-users',
        title: 'Aucun responsable enregistré',
        detail: 'Complétez les contacts du dossier pour joindre la famille.',
      });
    }
    if (!this.child?.current_class_id) {
      items.push({
        tone: 'info',
        icon: 'i-smile',
        title: 'Aucune classe affectée',
        detail: 'Affectez l’enfant à un groupe ECODIM.',
      });
    }
    if (!items.length) {
      items.push({
        tone: 'success',
        icon: 'i-check-circle',
        title: 'Dossier à jour',
        detail: 'Les contacts et autorisations principales sont renseignés.',
      });
    }
    return items.slice(0, 3);
  }

  get documentRows(): Array<{ icon: string; title: string; detail: string; status: string; tone: string; missing: boolean; action: string }> {
    const valid = this.validAuthorizations.length;
    return [
      {
        icon: 'i-shield',
        title: 'Autorisations de récupération',
        detail: valid
          ? `${valid} personne(s) autorisée(s) · ${this.authorizations.length} au total`
          : 'Aucune autorisation active enregistrée',
        status: valid ? 'Validé' : 'À fournir',
        tone: valid ? 'present' : 'expected',
        missing: !valid,
        action: 'auth',
      },
      {
        icon: 'i-file',
        title: 'Autorisation parentale signée',
        detail: 'Document non disponible dans le dossier numérique',
        status: 'À fournir',
        tone: 'expected',
        missing: true,
        action: 'upload',
      },
      {
        icon: 'i-file',
        title: 'Certificat de naissance',
        detail: 'Document non disponible dans le dossier numérique',
        status: 'À fournir',
        tone: 'expected',
        missing: true,
        action: 'upload',
      },
      {
        icon: 'i-alert',
        title: 'Fiche sanitaire / allergies',
        detail: 'À fournir avant la prochaine séance',
        status: 'À fournir',
        tone: 'expected',
        missing: true,
        action: 'upload',
      },
    ];
  }

  get hasValidAuthorization(): boolean {
    return this.validAuthorizations.length > 0;
  }

  selectTab(tab: ChildTab): void {
    this.selectedTab = tab;
    if (tab === 'overview') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    this.scrollToSection(tab);
  }

  openEditForm(): void {
    if (this.child) {
      this.setEditForm(this.child);
    }
    this.showEditForm = true;
  }

  openClassForm(): void {
    this.selectedClassId = this.child?.current_class_id ?? '';
    this.showClassForm = true;
  }

  openGuardianForm(): void {
    this.guardianForm = {
      name: '',
      phone: '',
      relationship: '',
      is_legal_guardian: true,
      is_primary_contact: false,
      member: '',
    };
    this.showGuardianForm = true;
  }

  openAuthForm(): void {
    this.authForm = { name: '', phone: '', relationship: '', valid_until: '', member: '' };
    this.showAuthForm = true;
  }

  openPickupModal(): void {
    this.selectedAuthorizationId = this.validAuthorizations[0]?.id ?? '';
    this.handoffNote = '';
    this.showPickupModal = true;
  }

  openRevoke(authorization: EcodimPickupAuthorization): void {
    this.pendingRevokeId = authorization.id;
  }

  closeModals(): void {
    this.showEditForm = false;
    this.showClassForm = false;
    this.showGuardianForm = false;
    this.showAuthForm = false;
    this.showPickupModal = false;
    this.pendingRevokeId = '';
  }

  saveChild(): void {
    const child = this.child;
    if (!child || this.saving) return;
    this.saving = true;
    this.errorMessage = '';
    this.ecodimService.updateChild(child.id, {
      ...this.editForm,
      first_name: this.editForm.first_name.trim(),
      last_name: this.editForm.last_name.trim(),
      date_of_birth: this.editForm.date_of_birth || null,
      member: this.editForm.member || null,
      family: this.editForm.family || null,
    }).subscribe({
      next: () => {
        this.saving = false;
        this.showEditForm = false;
        this.notify('Les informations de l’enfant ont été mises à jour.', 'success');
        this.loadChild(child.id);
      },
      error: (error: HttpErrorResponse) => {
        this.saving = false;
        this.setError(error, 'Les informations de l’enfant n’ont pas pu être enregistrées.');
      },
    });
  }

  saveClass(): void {
    const child = this.child;
    if (!child || !this.selectedClassId || this.saving) return;
    this.saving = true;
    this.errorMessage = '';
    this.ecodimService.enrollChild(child.id, this.selectedClassId).subscribe({
      next: () => {
        this.saving = false;
        this.showClassForm = false;
        this.notify('La classe de l’enfant a été mise à jour.', 'success');
        this.loadChild(child.id);
      },
      error: (error: HttpErrorResponse) => {
        this.saving = false;
        this.setError(error, 'La classe n’a pas pu être mise à jour.');
      },
    });
  }

  submitGuardian(): void {
    const child = this.child;
    if (!child || this.saving) return;
    this.saving = true;
    this.errorMessage = '';
    this.ecodimService.createGuardian(child.id, {
      ...this.guardianForm,
      name: this.guardianForm.name.trim(),
      phone: this.guardianForm.phone.trim(),
      relationship: this.guardianForm.relationship.trim(),
      member: this.guardianForm.member || null,
    }).subscribe({
      next: () => {
        this.saving = false;
        this.showGuardianForm = false;
        this.notify('Le responsable a été ajouté au dossier.', 'success');
        this.loadChild(child.id);
      },
      error: (error: HttpErrorResponse) => {
        this.saving = false;
        this.setError(error, 'Le responsable n’a pas pu être ajouté.');
      },
    });
  }

  submitAuthorization(): void {
    const child = this.child;
    if (!child || this.saving) return;
    this.saving = true;
    this.errorMessage = '';
    this.ecodimService.createPickupAuthorization(child.id, {
      name: this.authForm.name.trim(),
      phone: this.authForm.phone.trim(),
      relationship: this.authForm.relationship.trim(),
      valid_until: this.authForm.valid_until || null,
      member: this.authForm.member || null,
    }).subscribe({
      next: () => {
        this.saving = false;
        this.showAuthForm = false;
        this.notify('La personne a été ajoutée aux autorisations de récupération.', 'success');
        this.loadChild(child.id);
      },
      error: (error: HttpErrorResponse) => {
        this.saving = false;
        this.setError(error, 'L’autorisation n’a pas pu être enregistrée.');
      },
    });
  }

  confirmPickup(): void {
    const child = this.child;
    if (!child || !this.selectedAuthorizationId || this.saving) return;
    this.saving = true;
    this.errorMessage = '';
    this.ecodimService.recordHandoff(child.id, this.selectedAuthorizationId, this.handoffNote.trim()).subscribe({
      next: () => {
        this.saving = false;
        this.showPickupModal = false;
        this.handoffNote = '';
        this.notify('La remise de l’enfant a été enregistrée.', 'success');
        this.loadChild(child.id);
      },
      error: (error: HttpErrorResponse) => {
        this.saving = false;
        this.setError(error, 'La remise n’a pas pu être enregistrée.');
      },
    });
  }

  confirmRevoke(): void {
    const child = this.child;
    if (!child || !this.pendingRevokeId || this.saving) return;
    this.saving = true;
    this.errorMessage = '';
    this.ecodimService.revokePickupAuthorization(child.id, this.pendingRevokeId).subscribe({
      next: () => {
        this.saving = false;
        this.pendingRevokeId = '';
        this.notify('L’autorisation de récupération a été révoquée.', 'success');
        this.loadChild(child.id);
      },
      error: (error: HttpErrorResponse) => {
        this.saving = false;
        this.setError(error, 'L’autorisation n’a pas pu être révoquée.');
      },
    });
  }

  printDossier(): void {
    window.print();
  }

  addNote(): void {
    this.notify('La saisie de notes pastorales sera disponible prochainement.', 'success');
  }

  uploadDocument(): void {
    this.notify('Le stockage documentaire n’est pas encore activé pour ce dossier.', 'success');
  }

  isAuthorizationValid(authorization: EcodimPickupAuthorization): boolean {
    if (authorization.status !== 'ACTIVE') return false;
    const today = this.todayIso();
    return authorization.valid_from <= today && (!authorization.valid_until || authorization.valid_until >= today);
  }

  isExpiringSoon(authorization: EcodimPickupAuthorization): boolean {
    if (!this.isAuthorizationValid(authorization) || !authorization.valid_until) return false;
    const today = new Date();
    const expiry = new Date(`${authorization.valid_until}T23:59:59`);
    const days = (expiry.getTime() - today.getTime()) / 86400000;
    return days <= 30;
  }

  authorizationStatusLabel(authorization: EcodimPickupAuthorization): string {
    if (authorization.status === 'REVOKED') return 'Révoquée';
    if (authorization.status === 'SUSPENDED') return 'Suspendue';
    if (!this.isAuthorizationValid(authorization)) return 'Hors période';
    if (this.isExpiringSoon(authorization)) return 'Expire bientôt';
    return 'Active';
  }

  authorizationStatusClass(authorization: EcodimPickupAuthorization): string {
    if (authorization.status === 'REVOKED' || authorization.status === 'SUSPENDED') return 'absent';
    if (!this.isAuthorizationValid(authorization)) return 'expected';
    if (this.isExpiringSoon(authorization)) return 'expected';
    return 'present';
  }

  validUntilLabel(authorization: EcodimPickupAuthorization): string {
    if (!authorization.valid_until) return 'Sans date d’expiration';
    return `Valide jusqu’au ${this.formatDate(authorization.valid_until)}`;
  }

  guardianInitials(guardian: EcodimGuardian): string {
    return guardian.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part.charAt(0))
      .join('')
      .toLocaleUpperCase('fr-FR');
  }

  authorizationInitials(authorization: EcodimPickupAuthorization): string {
    return authorization.name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part.charAt(0))
      .join('')
      .toLocaleUpperCase('fr-FR');
  }

  avatarClass(index: number): string {
    return ['green', 'blue', 'orange', 'rose', 'purple', 'teal'][index % 6];
  }

  trackByGuardianId(_: number, guardian: EcodimGuardian): string {
    return guardian.id;
  }

  trackByAuthorizationId(_: number, authorization: EcodimPickupAuthorization): string {
    return authorization.id;
  }

  trackByHandoffId(_: number, handoff: EcodimChildDetail['handoffs'][number]): string {
    return handoff.id;
  }

  trackByIndex(index: number): number {
    return index;
  }

  private get completionCriteria(): boolean[] {
    if (!this.child) return [];
    return [
      !!this.child.date_of_birth,
      !!this.child.gender,
      !!this.child.family,
      !!this.child.member || !!this.child.person,
      !!this.child.current_class_id,
      this.guardianCount > 0,
      this.legalGuardianCount > 0,
      this.validAuthorizations.length > 0,
    ];
  }

  private applyChild(child: EcodimChildDetail): void {
    this.child = child;
    this.setEditForm(child);
    this.selectedClassId = child.current_class_id ?? '';
    this.shellContext.setDetailLabel(`${child.first_name} ${child.last_name}`);
  }

  private loadChurchOptions(churchId: string): void {
    this.ecodimService.getLinkableMembers(churchId).subscribe({
      next: (members) => this.members = members,
      error: (error: HttpErrorResponse) => this.setError(error, 'Impossible de charger les profils membres.'),
    });
    this.ecodimService.getLinkableFamilies(churchId).subscribe({
      next: (families) => this.families = families,
      error: (error: HttpErrorResponse) => this.setError(error, 'Impossible de charger les familles.'),
    });
    this.ecodimService.getClasses(churchId).subscribe({
      next: (classes) => this.classes = classes,
      error: (error: HttpErrorResponse) => this.setError(error, 'Impossible de charger les classes.'),
    });
  }

  private loadChild(childId: string): void {
    this.ecodimService.getChild(childId).subscribe({
      next: (child) => this.applyChild(child),
      error: (error: HttpErrorResponse) => this.setError(error, 'Les informations mises à jour n’ont pas pu être rechargées.'),
    });
  }

  private setEditForm(child: EcodimChild): void {
    this.editForm = {
      first_name: child.first_name,
      last_name: child.last_name,
      date_of_birth: child.date_of_birth ?? '',
      gender: child.gender,
      status: child.status,
      member: child.member ?? '',
      family: child.family ?? '',
    };
  }

  private scrollToSection(id: string): void {
    setTimeout(() => {
      const section = document.getElementById(id);
      section?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  }

  private todayIso(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }

  private formatDate(value: string): string {
    const date = new Date(value.length <= 10 ? `${value}T00:00:00` : value);
    return new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(date);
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

  private setError(error: HttpErrorResponse, fallback: string): void {
    const detail = error.error?.detail;
    const message = typeof detail === 'string' ? detail : fallback;
    this.errorMessage = message;
    this.notify(message, 'error');
  }
}
