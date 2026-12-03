import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, OnInit, Output } from '@angular/core';
import { NavigationEnd, Router, RouterLink, RouterLinkActive } from '@angular/router';
import { filter, startWith } from 'rxjs';
import { MeResponse } from '../../core/models/auth';
import { AuthService } from '../../core/services/auth.service';
import { ConfigurationService } from '../../core/services/configuration.service';
import { TenantService } from '../../core/services/tenant.service';

interface SidebarNavItem {
  section: string;
  label: string;
  path: string;
  icon: string;
  badge?: string;
  adminOnly?: boolean;
  superAdminOnly?: boolean;
  alwaysVisible?: boolean;
  dashboardOnly?: boolean;
  reportOnly?: boolean;
  permissionModule?: string;
  exact?: boolean;
}

@Component({
  selector: 'app-sidebar',
  standalone: true,
  imports: [CommonModule, RouterLink, RouterLinkActive],
  templateUrl: './sidebar.component.html',
  styleUrl: './sidebar.component.scss',
})
export class SidebarComponent implements OnInit {
  @Input() open = false;
  @Output() closeSidebar = new EventEmitter<void>();
  showAdminItems = false;
  showSuperAdminLink = false;
  user: MeResponse | null = null;
  organizationName = 'ChurchOS';
  activeChurchName = '';
  churchLogoUrl: string | null = null;
  churchLogoAlt = '';
  private showAllModules = false;
  private permissionCodes: string[] = [];
  private churchLogoRequestId = 0;

  constructor(
    private authService: AuthService,
    private configurationService: ConfigurationService,
    private tenantService: TenantService,
    private router: Router,
  ) {}

  ngOnInit(): void {
    this.router.events.pipe(filter((event) => event instanceof NavigationEnd), startWith(null)).subscribe(() => this.loadAdminAccess());
  }

  get orgInitials(): string {
    return this.initials(this.displayName, 2);
  }

  get displayName(): string {
    return this.activeChurchName || this.organizationName;
  }

  get userName(): string {
    if (!this.user) {
      return 'Compte utilisateur';
    }
    const source = this.user.username || this.user.email || 'Compte utilisateur';
    return source
      .replace(/[._-]+/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part.charAt(0).toLocaleUpperCase('fr-FR') + part.slice(1))
      .join(' ');
  }

  get userInitials(): string {
    return this.initials(this.userName, 2);
  }

  get roleLabel(): string {
    if (this.user?.is_superuser) {
      return 'Super administrateur';
    }
    const role = this.activeRole;
    if (role === 'owner') return 'Propriétaire';
    if (role === 'admin') return 'Administrateur';
    return 'Membre';
  }

  get visibleNavItems(): SidebarNavItem[] {
    return this.navItems.filter((item) => {
      if (item.superAdminOnly) return this.showSuperAdminLink;
      if (item.dashboardOnly || item.adminOnly) return this.showAdminItems;
      if (item.alwaysVisible) return true;
      if (item.reportOnly) {
        return this.showAllModules
          || this.permissionCodes.includes('finance.read')
          || this.permissionCodes.includes('finance.report.read');
      }
      return !item.permissionModule || this.hasModuleAccess(item.permissionModule);
    });
  }

  isSectionStart(index: number): boolean {
    return index === 0 || this.visibleNavItems[index - 1].section !== this.visibleNavItems[index].section;
  }

  trackByPath(_: number, item: SidebarNavItem): string {
    return item.path;
  }

  private get activeRole(): string | undefined {
    const activeId = this.user?.active_organization?.tenant_id;
    if (!activeId || !this.user) return undefined;
    return this.user.organizations.find((organization) => organization.tenant_id === activeId)?.role;
  }

  private loadAdminAccess(): void {
    if (!this.authService.isAuthenticated()) {
      this.user = null;
      this.organizationName = 'ChurchOS';
      this.activeChurchName = '';
      this.showAdminItems = false;
      this.showSuperAdminLink = false;
      this.showAllModules = false;
      this.permissionCodes = [];
      this.churchLogoRequestId += 1;
      this.churchLogoUrl = null;
      this.churchLogoAlt = '';
      return;
    }
    this.authService.me().subscribe({
      next: (user) => {
        this.user = user;
        this.organizationName = user.active_organization?.name || 'ChurchOS';
        this.loadChurchLogo();
        const activeId = user.active_organization?.tenant_id;
        const role = user.organizations.find((organization) => organization.tenant_id === activeId)?.role;
        this.showSuperAdminLink = !!user.is_superuser;
        this.showAdminItems = !user.is_superuser && (role === 'owner' || role === 'admin');
        this.showAllModules = this.showAdminItems;
        if (user.is_superuser || this.showAllModules) {
          this.permissionCodes = [];
          return;
        }
        this.configurationService.getAccess().subscribe({
          next: (access) => this.permissionCodes = access.permission_codes,
          error: () => this.permissionCodes = [],
        });
      },
      error: () => {
        this.user = null;
        this.organizationName = 'ChurchOS';
        this.activeChurchName = '';
        this.churchLogoRequestId += 1;
        this.churchLogoUrl = null;
        this.churchLogoAlt = '';
        this.showAdminItems = false;
        this.showSuperAdminLink = false;
        this.showAllModules = false;
        this.permissionCodes = [];
      },
    });
  }

  private loadChurchLogo(): void {
    const requestId = ++this.churchLogoRequestId;
    this.activeChurchName = '';
    this.churchLogoUrl = null;
    this.churchLogoAlt = '';
    this.tenantService.churchContext().subscribe({
      next: (context) => {
        if (requestId !== this.churchLogoRequestId) return;
        const church = context.churches.find(
          (item) => item.church_id === context.default_church_id,
        ) ?? context.churches[0];
        this.activeChurchName = church?.name ?? '';
        this.churchLogoUrl = church?.logo_primary ?? null;
        this.churchLogoAlt = church ? `Logo de ${church.name}` : '';
      },
      error: () => {
        if (requestId !== this.churchLogoRequestId) return;
        this.activeChurchName = '';
        this.churchLogoUrl = null;
        this.churchLogoAlt = '';
      },
    });
  }

  private hasModuleAccess(module: string): boolean {
    return this.showAllModules || this.permissionCodes.some((code) => code.startsWith(`${module}.`));
  }

  private initials(value: string, count: number): string {
    const words = value.split(/\s+/).filter(Boolean);
    if (!words.length) return '?';
    if (words.length === 1) return words[0].slice(0, count).toLocaleUpperCase('fr-FR');
    return words.slice(0, count).map((word) => word.charAt(0)).join('').toLocaleUpperCase('fr-FR');
  }

  readonly navItems: SidebarNavItem[] = [
    { section: 'Pilotage', label: 'Tableau de bord', path: '/dashboard', icon: 'i-grid', dashboardOnly: true, exact: true },
    { section: 'Pilotage', label: 'Membres', path: '/members', icon: 'i-users', permissionModule: 'members' },
    { section: 'Pilotage', label: 'Personnes', path: '/people', icon: 'i-user', permissionModule: 'people' },
    { section: 'Pilotage', label: 'Familles', path: '/families', icon: 'i-home', permissionModule: 'families' },
    { section: 'Pilotage', label: 'Événements', path: '/events', icon: 'i-calendar', permissionModule: 'events' },

    { section: "Vie d'église", label: 'Présences', path: '/attendance', icon: 'i-check-square', permissionModule: 'attendance' },
    { section: "Vie d'église", label: 'ECODIM', path: '/ecodim', icon: 'i-smile', permissionModule: 'ecodim' },
    { section: "Vie d'église", label: 'Communication', path: '/communication', icon: 'i-bell', permissionModule: 'communication' },
    { section: "Vie d'église", label: 'Finances', path: '/finance', icon: 'i-wallet', permissionModule: 'finance', exact: true },
    { section: "Vie d'église", label: 'Suivi pastoral', path: '/pastoral', icon: 'i-heart', permissionModule: 'pastoral' },
    { section: "Vie d'église", label: 'Ministères', path: '/ministries', icon: 'i-users', permissionModule: 'ministries' },
    { section: "Vie d'église", label: 'Tribus', path: '/tribes', icon: 'i-home', permissionModule: 'ministries' },

    { section: 'Finances', label: 'Rapports', path: '/finance/reports', icon: 'i-file', reportOnly: true },
    { section: 'Finances', label: 'Journal de caisse', path: '/finance/cash-journal', icon: 'i-clock', reportOnly: true },

    { section: 'Mon espace', label: 'Mes tâches', path: '/tasks', icon: 'i-check-circle', alwaysVisible: true },
    { section: 'Mon espace', label: 'Mon profil', path: '/profile', icon: 'i-user', alwaysVisible: true },

    { section: 'Organisation', label: 'Configuration', path: '/configuration', icon: 'i-spark', adminOnly: true },
    { section: 'Organisation', label: 'Églises', path: '/admin/churches', icon: 'i-home', adminOnly: true },
    { section: 'Organisation', label: 'Campus', path: '/admin/campuses', icon: 'i-grid', adminOnly: true },

    { section: 'Plateforme', label: 'Superadministration', path: '/admin', icon: 'i-shield', superAdminOnly: true },
  ];
}
