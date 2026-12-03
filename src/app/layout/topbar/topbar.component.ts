import { CommonModule } from '@angular/common';
import { Component, DestroyRef, EventEmitter, OnInit, Output } from '@angular/core';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { filter, startWith } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '../../core/services/auth.service';
import { MeResponse } from '../../core/models/auth';
import { NotificationService } from '../../core/services/notification.service';
import { ShellContextService } from '../../core/services/shell-context.service';
import { TenantService } from '../../core/services/tenant.service';

interface BreadcrumbItem {
  label: string;
  link?: string;
}

@Component({
  selector: 'app-topbar',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './topbar.component.html',
  styleUrl: './topbar.component.scss',
})
export class TopbarComponent implements OnInit {
  @Output() menuToggle = new EventEmitter<void>();
  profileOpen = false;
  user: MeResponse | null = null;
  organizationName = 'ChurchOS';
  breadcrumb: BreadcrumbItem[] = [{ label: 'Accueil', link: '/dashboard' }];
  globalSearch = '';
  private detailLabel = '';

  constructor(
    private authService: AuthService,
    private tenantService: TenantService,
    private router: Router,
    private notificationService: NotificationService,
    private shellContext: ShellContextService,
    private destroyRef: DestroyRef,
  ) {}

  ngOnInit(): void {
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      startWith(null),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(() => {
      this.profileOpen = false;
      this.updateBreadcrumb();
      this.loadUser();
    });

    this.shellContext.detailLabel$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((label) => {
      this.detailLabel = label;
      this.updateBreadcrumb();
    });
  }

  get searchPlaceholder(): string {
    if (this.router.url.startsWith('/ecodim')) return 'Rechercher un enfant, une classe…';
    if (this.router.url.startsWith('/families')) return 'Rechercher une famille, un membre…';
    if (this.router.url.startsWith('/members') || this.router.url.startsWith('/people')) return 'Rechercher un membre, une personne…';
    return 'Rechercher dans ChurchOS…';
  }

  get userDisplayName(): string {
    if (!this.user) return 'Compte utilisateur';
    return this.humanize(this.user.username || this.user.email || 'Compte utilisateur');
  }

  get userInitials(): string {
    return this.initials(this.userDisplayName, 2);
  }

  get roleLabel(): string {
    if (this.user?.is_superuser) return 'Super administrateur';
    const role = this.activeRole;
    if (role === 'owner') return 'Propriétaire';
    if (role === 'admin') return 'Administrateur';
    return 'Membre';
  }

  get isTenantAdmin(): boolean {
    const role = this.activeRole;
    return role === 'owner' || role === 'admin';
  }

  toggleProfile(): void {
    this.profileOpen = !this.profileOpen;
  }

  openNotifications(): void {
    this.notificationService.showInfo(
      this.router.url.startsWith('/ecodim')
        ? "3 notifications ECODIM à consulter."
        : "Vous êtes à jour. Aucune nouvelle notification.",
    );
  }

  openHelp(): void {
    this.notificationService.showInfo("Centre d'aide ChurchOS : contactez votre administrateur pour toute assistance.");
  }

  logout(): void {
    this.authService.logout().subscribe({
      next: () => this.finishLogout(),
      error: () => { this.authService.clearSession(); this.finishLogout(); },
    });
  }

  private get activeRole(): string | undefined {
    const activeId = this.user?.active_organization?.tenant_id;
    if (!activeId || !this.user) return undefined;
    return this.user.organizations.find((organization) => organization.tenant_id === activeId)?.role;
  }

  private finishLogout(): void {
    this.tenantService.setOrganization(null);
    this.router.navigateByUrl('/login');
  }

  private loadUser(): void {
    if (!this.authService.isAuthenticated()) {
      this.user = null;
      this.organizationName = 'ChurchOS';
      return;
    }
    this.authService.me().subscribe({
      next: (user) => {
        this.user = user;
        this.organizationName = user.active_organization?.name || 'ChurchOS';
        if (user.active_organization) {
          this.tenantService.setOrganization({ tenant_id: user.active_organization.tenant_id, name: user.active_organization.name });
        }
      },
      error: () => { this.user = null; this.organizationName = 'ChurchOS'; },
    });
  }

  private updateBreadcrumb(): void {
    const path = this.router.url.split('?')[0].split('#')[0];
    const segments = path.split('/').filter(Boolean).map((segment) => decodeURIComponent(segment));
    const items: BreadcrumbItem[] = [{ label: 'Accueil', link: '/dashboard' }];

    if (!segments.length || (segments.length === 1 && segments[0] === 'dashboard')) {
      items.push({ label: 'Tableau de bord' });
      this.breadcrumb = items;
      return;
    }

    const root = segments[0];
    const rootLabel = this.labelFor(root);

    if (root === 'finance' && segments[1]) {
      items.push({ label: 'Finances', link: '/finance' });
      items.push({ label: this.labelFor(segments[1]) });
      this.breadcrumb = items;
      return;
    }

    if (root === 'admin' && segments[1]) {
      items.push({ label: 'Administration' });
      items.push({ label: this.labelFor(segments[1]) });
      this.breadcrumb = items;
      return;
    }

    if (segments.length > 1) {
      items.push({ label: rootLabel, link: `/${root}` });
      const detail = this.detailLabel || this.defaultDetailLabel(root);
      items.push({ label: detail });
    } else {
      items.push({ label: rootLabel });
    }

    this.breadcrumb = items;
  }

  private defaultDetailLabel(root: string): string {
    if (root === 'members') return 'Fiche membre';
    if (root === 'families') return 'Fiche famille';
    if (root === 'people') return 'Fiche personne';
    if (root === 'events') return "Fiche événement";
    if (root === 'pastoral') return 'Dossier pastoral';
    return 'Détail';
  }

  private labelFor(segment: string): string {
    const labels: Record<string, string> = {
      dashboard: 'Tableau de bord',
      members: 'Membres',
      people: 'Personnes',
      families: 'Familles',
      events: 'Événements',
      attendance: 'Présences',
      ecodim: 'ECODIM',
      finance: 'Finances',
      reports: 'Rapports',
      'cash-journal': 'Journal de caisse',
      pastoral: 'Suivi pastoral',
      cases: 'Dossier pastoral',
      ministries: 'Ministères',
      tribes: 'Tribus',
      tasks: 'Mes tâches',
      profile: 'Mon profil',
      admin: 'Administration',
      churches: 'Églises',
      campuses: 'Campus',
      configuration: 'Configuration',
      children: 'Dossier enfant',
    };
    return labels[segment] || this.humanize(segment);
  }

  private humanize(value: string): string {
    return value
      .replace(/[._-]+/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toLocaleUpperCase('fr-FR') + part.slice(1))
      .join(' ');
  }

  private initials(value: string, count: number): string {
    const words = value.split(/\s+/).filter(Boolean);
    if (!words.length) return '?';
    if (words.length === 1) return words[0].slice(0, count).toLocaleUpperCase('fr-FR');
    return words.slice(0, count).map((word) => word.charAt(0)).join('').toLocaleUpperCase('fr-FR');
  }
}
