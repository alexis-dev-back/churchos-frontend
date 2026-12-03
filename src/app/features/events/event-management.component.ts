import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { BrowserMultiFormatReader, IScannerControls } from '@zxing/browser';
import * as QRCode from 'qrcode';
import { Church, Campus } from '../../core/models/tenant';
import {
  ChurchEvent,
  EventAttendance,
  EventManagerAccess,
  EventOccurrence,
  EventRegistration,
  EventScanResult,
  EventStatistics,
  EventWriteRequest,
} from '../../core/models/event';
import { EventService } from '../../core/services/event.service';
import { TenantService } from '../../core/services/tenant.service';

type EventTab = 'UPCOMING' | 'DRAFT' | 'IN_PROGRESS' | 'PAST' | 'ALL';
type DrawerSection = 'occurrences' | 'registrations' | 'checkin' | 'statistics';

interface EventCalendarEntry {
  event: ChurchEvent;
  occurrence: EventOccurrence;
}

interface EventCalendarCell {
  day: number | null;
  entries: EventCalendarEntry[];
  isToday: boolean;
}

interface MiniCalendarCell {
  day: number | null;
  events: ChurchEvent[];
  statuses: string[];
  isToday: boolean;
}

interface UpcomingOccurrence {
  event: ChurchEvent;
  occurrence: EventOccurrence;
  startsAt: Date;
}

interface AttentionItem {
  tone: 'orange' | 'blue' | 'green' | '';
  icon: string;
  title: string;
  text: string;
  action: string;
  actionType: 'publish' | 'registrations' | 'checkin' | 'report' | 'archive' | 'open';
  eventId: string;
}

interface CategoryOption {
  value: string;
  label: string;
  count: number;
  className: string;
}

interface FilterOption {
  value: string;
  label: string;
}

@Component({
  selector: 'app-event-management',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule],
  templateUrl: './event-management.component.html',
})
export class EventManagementComponent implements OnInit, OnDestroy {
  @ViewChild('video') video?: ElementRef<HTMLVideoElement>;
  @ViewChild('drawerBody') drawerBody?: ElementRef<HTMLElement>;

  eventId: string | null = null;
  events: ChurchEvent[] = [];
  access: EventManagerAccess | null = null;
  churchSelectionFixed = false;
  event: ChurchEvent | null = null;
  churches: Church[] = [];
  campuses: Campus[] = [];
  selectedOccurrence: EventOccurrence | null = null;
  registrations: EventRegistration[] = [];
  attendances: EventAttendance[] = [];
  statistics: EventStatistics | null = null;
  scanCode = '';
  scanResult: EventScanResult | null = null;
  selfCheckinQr = '';

  activeTab: EventTab = 'UPCOMING';
  search = '';
  categoryFilter = '';
  scopeFilter = '';
  calendarView = false;
  calendarMonth = new Date().getMonth();
  calendarYear = new Date().getFullYear();

  loading = false;
  drawerLoading = false;
  saving = false;
  showCreate = false;
  publishOnCreate = false;
  scannerOpen = false;
  showSeriesEdit = false;
  showOccurrenceEdit = false;

  errorMessage = '';
  successMessage = '';
  toastMessage = '';
  toastTone: 'success' | 'error' = 'success';

  private scannerControls?: IScannerControls;
  private reader = new BrowserMultiFormatReader();
  private toastTimer?: number;
  private pendingDrawerSection: DrawerSection | null = null;
  private defaultChurchId: string | null = null;
  private readonly now = new Date();
  private readonly todayStart = new Date(this.now.getFullYear(), this.now.getMonth(), this.now.getDate());
  readonly localTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  readonly weekdays = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
  readonly miniWeekdays = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
  readonly calendarMonths = [
    'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
    'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre',
  ];
  readonly eventTabs: Array<{ value: EventTab; label: string }> = [
    { value: 'UPCOMING', label: 'À venir' },
    { value: 'DRAFT', label: 'Brouillons' },
    { value: 'IN_PROGRESS', label: 'En cours' },
    { value: 'PAST', label: 'Passés' },
    { value: 'ALL', label: 'Tous' },
  ];
  readonly defaultCategories = ['Culte', 'Louange', 'Formation', 'Jeunesse', 'Communauté', 'Prière'];

  eventForm = this.fb.group({
    title: ['', Validators.required],
    description: [''],
    category: ['Culte'],
    scope: ['CHURCH' as 'CHURCH' | 'CAMPUS' | 'ORGANIZATION', Validators.required],
    church_id: [''],
    campus_id: [''],
    included_church_ids: [[] as string[]],
    location: [''],
    timezone: [this.localTimezone, Validators.required],
    starts_at: ['', Validators.required],
    ends_at: ['', Validators.required],
    registration_mode: ['REQUIRED' as 'DISABLED' | 'OPTIONAL' | 'REQUIRED', Validators.required],
    capacity: ['150'],
    waitlist_enabled: [true],
    checkin_mode: ['SELF' as 'DISABLED' | 'REGISTRATION' | 'SELF', Validators.required],
    checkin_opens_at: [''],
    checkin_closes_at: [''],
    recurrence_frequency: ['NONE' as 'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY', Validators.required],
    recurrence_interval: [1, Validators.required],
    recurrence_until: [''],
  });

  seriesForm = this.fb.group({
    title: ['', Validators.required],
    description: [''],
    category: [''],
    location: [''],
    starts_at: [''],
    ends_at: [''],
    occurrence_location: [''],
  });

  occurrenceForm = this.fb.group({
    starts_at: ['', Validators.required],
    ends_at: ['', Validators.required],
    location: [''],
  });

  constructor(
    private fb: FormBuilder,
    private route: ActivatedRoute,
    private router: Router,
    private eventsApi: EventService,
    private tenant: TenantService,
  ) {}

  ngOnInit(): void {
    const drawerSection = this.readDrawerSectionState();
    if (drawerSection) this.pendingDrawerSection = drawerSection;
    this.route.paramMap.subscribe((params) => {
      const nextId = params.get('id');
      const previousId = this.eventId;
      this.eventId = nextId;
      if (nextId) {
        if (previousId !== nextId) {
          this.event = null;
          this.selectedOccurrence = null;
        }
        this.loadEvent();
      } else {
        this.event = null;
        this.selectedOccurrence = null;
        this.statistics = null;
        this.registrations = [];
        this.attendances = [];
        this.closeScanner();
        this.loadEvents();
      }
      this.syncBodyLock();
    });

    this.loadEvents();
    this.eventsApi.managerAccess().subscribe({
      next: (access) => {
        this.access = access;
        if (!access.is_organization_admin) this.eventForm.controls.scope.setValue('CHURCH');
        this.tenant.churchContext().subscribe({
          next: (context) => {
            const allowedChurchIds = new Set(access.churches.map((church) => church.church_id));
            this.churches = context.churches.filter((church) => allowedChurchIds.has(church.church_id));
            this.campuses = context.campuses.filter((campus) => allowedChurchIds.has(campus.church ?? ''));
            this.churchSelectionFixed = context.church_selection_fixed;
            this.defaultChurchId = context.default_church_id || this.churches[0]?.church_id || null;
            if (this.defaultChurchId) this.eventForm.controls.church_id.setValue(this.defaultChurchId);
          },
          error: (error) => this.setError(error),
        });
      },
      error: (error) => this.setError(error),
    });
  }

  ngOnDestroy(): void {
    this.closeScanner();
    window.clearTimeout(this.toastTimer);
    document.body.classList.remove('events-drawer-open');
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.closeTopDrawer();
  }

  get availableCampuses(): Campus[] {
    const churchId = this.eventForm.controls.church_id.value;
    if (!churchId) return this.campuses;
    return this.campuses.filter((campus) => campus.church === churchId);
  }

  get includedChurchIds(): string[] {
    return this.eventForm.controls.included_church_ids.value || [];
  }

  get categorySuggestions(): string[] {
    return [...new Set([...this.defaultCategories, ...this.events.map((event) => event.category).filter(Boolean)])].sort((a, b) => a.localeCompare(b, 'fr'));
  }

  get todayLabel(): string {
    return this.formatShortDateWithWeekday(this.now.toISOString(), this.localTimezone);
  }

  get composerChurchName(): string {
    const churchId = this.eventForm.controls.church_id.value;
    const church = this.churches.find((item) => item.church_id === churchId);
    if (church) return church.name;
    const accessChurch = this.access?.churches.find((item) => item.church_id === churchId);
    return accessChurch?.name || 'Votre église';
  }

  get composerScopeLabel(): string {
    const scope = this.eventForm.controls.scope.value;
    if (scope === 'ORGANIZATION') return "Toute l'organisation";
    if (scope === 'CAMPUS') {
      return this.availableCampuses.find((campus) => campus.campus_id === this.eventForm.controls.campus_id.value)?.name || 'Campus';
    }
    return this.composerChurchName;
  }

  get activeTabLabel(): string {
    return this.eventTabs.find((tab) => tab.value === this.activeTab)?.label || 'Tous';
  }

  get tabCounts(): Record<EventTab, number> {
    const counts: Record<EventTab, number> = { UPCOMING: 0, DRAFT: 0, IN_PROGRESS: 0, PAST: 0, ALL: this.events.length };
    this.events.forEach((event) => {
      counts[this.eventGroup(event)] += 1;
    });
    return counts;
  }

  tabCount(tab: EventTab): number {
    return this.tabCounts[tab];
  }

  setActiveTab(tab: EventTab): void {
    this.activeTab = tab;
  }

  get agendaEyebrow(): string {
    const labels: Record<EventTab, string> = {
      UPCOMING: 'Agenda',
      DRAFT: 'À finaliser',
      IN_PROGRESS: 'En direct',
      PAST: 'Archives',
      ALL: 'Vue globale',
    };
    return labels[this.activeTab];
  }

  get agendaTitle(): string {
    const labels: Record<EventTab, string> = {
      UPCOMING: 'Prochains événements',
      DRAFT: 'Brouillons à finaliser',
      IN_PROGRESS: 'Événements en cours',
      PAST: 'Historique des événements',
      ALL: 'Tous les événements',
    };
    return labels[this.activeTab];
  }

  get categoryOptions(): CategoryOption[] {
    const base = this.events.filter((event) => {
      if (this.activeTab !== 'ALL' && this.eventGroup(event) !== this.activeTab) return false;
      if (!this.matchesScope(event)) return false;
      return this.matchesSearch(event);
    });
    const categories = [...new Set(base.map((event) => event.category).filter((value): value is string => !!value))]
      .sort((a, b) => a.localeCompare(b, 'fr'));
    return [
      { value: '', label: 'Toutes', count: base.length, className: '' },
      ...categories.map((category) => ({
        value: category,
        label: category,
        count: base.filter((event) => event.category === category).length,
        className: this.categoryClass(category),
      })),
    ];
  }

  get scopeOptions(): FilterOption[] {
    const options: FilterOption[] = [{ value: '', label: 'Tous' }];
    if (this.events.some((event) => event.scope === 'ORGANIZATION') || this.access?.is_organization_admin) {
      options.push({ value: 'ORGANIZATION', label: "Toute l'organisation" });
    }
    this.churches.forEach((church) => options.push({ value: `CHURCH:${church.church_id}`, label: church.name }));
    this.campuses.forEach((campus) => options.push({ value: `CAMPUS:${campus.campus_id}`, label: campus.name }));
    return options;
  }

  get visibleEvents(): ChurchEvent[] {
    const filtered = this.events.filter((event) => {
      if (this.activeTab !== 'ALL' && this.eventGroup(event) !== this.activeTab) return false;
      if (!this.matchesScope(event)) return false;
      if (this.categoryFilter && event.category !== this.categoryFilter) return false;
      return this.matchesSearch(event);
    });
    return filtered.sort((left, right) => {
      if (this.activeTab === 'PAST') return this.primaryStartDate(right).getTime() - this.primaryStartDate(left).getTime();
      if (this.activeTab === 'ALL') {
        const rank: Record<string, number> = {
          IN_PROGRESS: 0, PUBLISHED: 1, DRAFT: 2, COMPLETED: 3, CANCELLED: 4, ARCHIVED: 5,
        };
        const rankDelta = (rank[left.status] ?? 6) - (rank[right.status] ?? 6);
        return rankDelta || this.primaryStartDate(left).getTime() - this.primaryStartDate(right).getTime();
      }
      return this.primaryStartDate(left).getTime() - this.primaryStartDate(right).getTime();
    });
  }

  get feedMetaStatus(): string {
    return this.statusSummary(this.visibleEvents);
  }

  get activeEvents(): ChurchEvent[] {
    return this.events.filter((event) => event.status === 'PUBLISHED' || event.status === 'IN_PROGRESS');
  }

  get upcomingCount(): number {
    return this.tabCounts.UPCOMING;
  }

  get totalEventsCount(): number {
    return this.events.length;
  }

  get totalConfirmedRegistrations(): number {
    return this.activeEvents.reduce((total, event) => total + event.occurrences
      .filter((occurrence) => occurrence.status !== 'CANCELLED' && occurrence.status !== 'ARCHIVED')
      .reduce((sum, occurrence) => sum + occurrence.registration_count, 0), 0);
  }

  get fillRate(): number {
    let capacity = 0;
    let reserved = 0;
    this.activeEvents.forEach((event) => {
      event.occurrences.forEach((occurrence) => {
        if (occurrence.registration_mode === 'DISABLED' || !occurrence.capacity) return;
        if (new Date(occurrence.ends_at).getTime() < this.todayStart.getTime()) return;
        capacity += occurrence.capacity;
        reserved += Math.min(occurrence.registration_count, occurrence.capacity);
      });
    });
    return capacity ? Math.round((reserved / capacity) * 100) : 0;
  }

  get fillRateLabel(): string {
    return this.fillRate ? `${this.fillRate} %` : '—';
  }

  get totalAttendance(): number {
    return this.activeEvents.reduce((total, event) => total + event.occurrences
      .reduce((sum, occurrence) => sum + occurrence.attendance_count, 0), 0);
  }

  get attendanceRate(): number {
    return this.totalConfirmedRegistrations
      ? Math.round((this.totalAttendance / this.totalConfirmedRegistrations) * 100)
      : 0;
  }

  get attendanceRateLabel(): string {
    return this.attendanceRate ? `${this.attendanceRate} %` : `${this.totalAttendance} ${this.totalAttendance > 1 ? 'présents' : 'présent'}`;
  }

  get todayEventsCount(): number {
    return this.activeEvents.filter((event) => event.occurrences.some((occurrence) => {
      const key = this.dateKeyInTimezone(occurrence.starts_at, event.timezone);
      return key === this.dateKeyInTimezone(this.now.toISOString(), this.localTimezone);
    })).length;
  }

  get featuredEvent(): ChurchEvent | null {
    const candidates = this.events
      .filter((event) => {
        if (event.status !== 'PUBLISHED' && event.status !== 'IN_PROGRESS') return false;
        if (this.eventGroup(event) === 'PAST') return false;
        const occurrence = this.primaryOccurrence(event);
        return !!occurrence && new Date(occurrence.ends_at).getTime() >= this.now.getTime();
      })
      .sort((left, right) => this.primaryStartDate(left).getTime() - this.primaryStartDate(right).getTime());
    const withRegistration = candidates.find((event) => this.primaryOccurrence(event)?.registration_mode !== 'DISABLED');
    return withRegistration || candidates[0] || null;
  }

  get featuredOccurrence(): EventOccurrence | null {
    return this.featuredEvent ? this.primaryOccurrence(this.featuredEvent) : null;
  }

  get featuredRegistered(): number {
    return this.featuredOccurrence?.registration_count || 0;
  }

  get featuredCapacity(): number | null {
    return this.featuredOccurrence?.capacity ?? null;
  }

  get featuredFillPercent(): number {
    return this.occurrenceFillPercent(this.featuredOccurrence);
  }

  get featuredRemainingLabel(): string {
    const occurrence = this.featuredOccurrence;
    if (!occurrence) return '';
    if (!occurrence.capacity) return 'Sans limite de places';
    const remaining = Math.max(0, occurrence.capacity - occurrence.registration_count);
    if (remaining === 0) return 'Complet';
    return `${this.formatNumber(remaining)} ${remaining === 1 ? 'place restante' : 'places restantes'}`;
  }

  get featuredDateLabel(): string {
    const event = this.featuredEvent;
    const occurrence = this.featuredOccurrence;
    return event && occurrence ? this.formatLongDate(occurrence.starts_at, event.timezone) : '';
  }

  get nextOccurrenceItems(): UpcomingOccurrence[] {
    const items: UpcomingOccurrence[] = [];
    this.activeEvents.forEach((event) => {
      event.occurrences.forEach((occurrence) => {
        if (occurrence.status === 'CANCELLED' || occurrence.status === 'ARCHIVED') return;
        if (new Date(occurrence.ends_at).getTime() < this.now.getTime()) return;
        items.push({ event, occurrence, startsAt: new Date(occurrence.starts_at) });
      });
    });
    return items.sort((left, right) => left.startsAt.getTime() - right.startsAt.getTime());
  }

  get nextOccurrencePreview(): UpcomingOccurrence[] {
    return this.nextOccurrenceItems.slice(0, 3);
  }

  get nextOccurrenceBadge(): number {
    return Math.min(3, this.nextOccurrenceItems.length);
  }

  get attentionItems(): AttentionItem[] {
    const items: AttentionItem[] = [];
    this.events
      .filter((event) => event.status === 'DRAFT')
      .sort((left, right) => right.updated_at.localeCompare(left.updated_at))
      .forEach((event) => items.push({
        tone: 'orange',
        icon: 'i-file',
        title: event.title,
        text: `Brouillon · ${this.scopeLabel(event)}`,
        action: 'Publier',
        actionType: 'publish',
        eventId: event.id,
      }));
    this.activeEvents.forEach((event) => {
      const occurrence = this.primaryOccurrence(event);
      if (occurrence && occurrence.waitlist_count > 0) {
        items.push({
          tone: 'blue',
          icon: 'i-users',
          title: event.title,
          text: `${this.formatNumber(occurrence.waitlist_count)} personne${occurrence.waitlist_count > 1 ? 's' : ''} en liste d’attente`,
          action: 'Traiter',
          actionType: 'registrations',
          eventId: event.id,
        });
      }
    });
    this.events.filter((event) => event.status === 'IN_PROGRESS').forEach((event) => {
      const occurrence = this.primaryOccurrence(event);
      if (!occurrence) return;
      items.push({
        tone: 'green',
        icon: 'i-qr',
        title: event.title,
        text: `Pointage · ${this.formatNumber(occurrence.attendance_count)}/${this.formatNumber(occurrence.registration_count)} ${occurrence.attendance_count > 1 ? 'présents' : 'présent'}`,
        action: 'Pointage',
        actionType: 'checkin',
        eventId: event.id,
      });
    });
    this.activeEvents.forEach((event) => {
      const occurrence = this.primaryOccurrence(event);
      if (!occurrence || !occurrence.capacity || occurrence.registration_count < occurrence.capacity) return;
      if (occurrence.waitlist_count > 0) return;
      items.push({
        tone: 'blue',
        icon: 'i-users',
        title: event.title,
        text: `Complet · ${this.formatNumber(occurrence.registration_count)} ${occurrence.registration_count > 1 ? 'inscrits' : 'inscrit'}`,
        action: 'Voir',
        actionType: 'registrations',
        eventId: event.id,
      });
    });
    return items.slice(0, 4);
  }

  get calendarMonthLabel(): string {
    return this.formatMonthYear(this.calendarYear, this.calendarMonth);
  }

  get calendarEntriesForMonth(): EventCalendarEntry[] {
    const entries: EventCalendarEntry[] = [];
    this.visibleEvents.forEach((event) => {
      event.occurrences.forEach((occurrence) => {
        const dateKey = this.dateKeyInTimezone(occurrence.starts_at, event.timezone);
        const [year, month] = dateKey.split('-').map(Number);
        if (year === this.calendarYear && month === this.calendarMonth + 1) {
          entries.push({ event, occurrence });
        }
      });
    });
    return entries.sort((left, right) => left.occurrence.starts_at.localeCompare(right.occurrence.starts_at));
  }

  get calendarCells(): EventCalendarCell[] {
    const firstWeekday = (new Date(Date.UTC(this.calendarYear, this.calendarMonth, 1)).getUTCDay() + 6) % 7;
    const dayCount = new Date(Date.UTC(this.calendarYear, this.calendarMonth + 1, 0)).getUTCDate();
    const cells: EventCalendarCell[] = Array.from({ length: firstWeekday }, () => ({ day: null, entries: [], isToday: false }));
    const entriesByDate = new Map<string, EventCalendarEntry[]>();
    this.calendarEntriesForMonth.forEach((entry) => {
      const dateKey = this.dateKeyInTimezone(entry.occurrence.starts_at, entry.event.timezone);
      const dateEntries = entriesByDate.get(dateKey) || [];
      dateEntries.push(entry);
      entriesByDate.set(dateKey, dateEntries);
    });
    const todayKey = this.dateKeyInTimezone(this.now.toISOString(), this.localTimezone);
    for (let day = 1; day <= dayCount; day += 1) {
      const dateKey = `${this.calendarYear}-${String(this.calendarMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      cells.push({ day, entries: entriesByDate.get(dateKey) || [], isToday: dateKey === todayKey });
    }
    while (cells.length % 7 !== 0) cells.push({ day: null, entries: [], isToday: false });
    return cells;
  }

  get miniCalendarCells(): MiniCalendarCell[] {
    const firstWeekday = (new Date(Date.UTC(this.calendarYear, this.calendarMonth, 1)).getUTCDay() + 6) % 7;
    const dayCount = new Date(Date.UTC(this.calendarYear, this.calendarMonth + 1, 0)).getUTCDate();
    const cells: MiniCalendarCell[] = Array.from({ length: firstWeekday }, () => ({ day: null, events: [], statuses: [], isToday: false }));
    const eventsByDate = new Map<string, ChurchEvent[]>();
    this.events.filter((event) => event.status !== 'ARCHIVED').forEach((event) => {
      event.occurrences.forEach((occurrence) => {
        const dateKey = this.dateKeyInTimezone(occurrence.starts_at, event.timezone);
        const [year, month] = dateKey.split('-').map(Number);
        if (year !== this.calendarYear || month !== this.calendarMonth + 1) return;
        const dayEvents = eventsByDate.get(dateKey) || [];
        if (!dayEvents.some((item) => item.id === event.id)) dayEvents.push(event);
        eventsByDate.set(dateKey, dayEvents);
      });
    });
    const todayKey = this.dateKeyInTimezone(this.now.toISOString(), this.localTimezone);
    for (let day = 1; day <= dayCount; day += 1) {
      const dateKey = `${this.calendarYear}-${String(this.calendarMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const dayEvents = eventsByDate.get(dateKey) || [];
      cells.push({
        day,
        events: dayEvents,
        statuses: [...new Set(dayEvents.map((event) => event.status))].slice(0, 3),
        isToday: dateKey === todayKey,
      });
    }
    while (cells.length % 7 !== 0) cells.push({ day: null, events: [], statuses: [], isToday: false });
    return cells;
  }

  setCalendarView(enabled: boolean): void {
    this.calendarView = enabled;
  }

  shiftCalendarMonth(amount: number): void {
    const shifted = new Date(Date.UTC(this.calendarYear, this.calendarMonth + amount, 1));
    this.calendarMonth = shifted.getUTCMonth();
    this.calendarYear = shifted.getUTCFullYear();
  }

  goToCurrentMonth(): void {
    const now = new Date();
    this.calendarMonth = now.getMonth();
    this.calendarYear = now.getFullYear();
  }

  setCategory(value: string): void {
    this.categoryFilter = this.categoryFilter === value ? '' : value;
  }

  clearFilters(): void {
    this.search = '';
    this.categoryFilter = '';
    this.scopeFilter = '';
  }

  resetAllFilters(): void {
    this.clearFilters();
    this.activeTab = 'ALL';
  }

  focusDrafts(): void {
    this.activeTab = 'DRAFT';
    this.calendarView = false;
    this.scrollToAgenda();
  }

  scrollToAgenda(): void {
    window.setTimeout(() => document.getElementById('agendaPanel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 40);
  }

  eventGroup(event: ChurchEvent): Exclude<EventTab, 'ALL'> {
    if (event.status === 'DRAFT') return 'DRAFT';
    if (event.status === 'IN_PROGRESS') return 'IN_PROGRESS';
    if (['COMPLETED', 'CANCELLED', 'ARCHIVED'].includes(event.status)) return 'PAST';
    const occurrences = this.sortedOccurrences(event).filter((occurrence) => occurrence.status !== 'CANCELLED' && occurrence.status !== 'ARCHIVED');
    if (!occurrences.length) return 'PAST';
    const last = occurrences[occurrences.length - 1];
    return new Date(last.ends_at).getTime() < this.todayStart.getTime() ? 'PAST' : 'UPCOMING';
  }

  primaryOccurrence(event: ChurchEvent): EventOccurrence | null {
    const occurrences = this.sortedOccurrences(event);
    if (!occurrences.length) return null;
    const active = occurrences.filter((occurrence) => occurrence.status !== 'CANCELLED' && occurrence.status !== 'ARCHIVED');
    const upcoming = active.find((occurrence) => new Date(occurrence.ends_at).getTime() >= this.now.getTime());
    return upcoming || active[active.length - 1] || occurrences[occurrences.length - 1];
  }

  private sortedOccurrences(event: ChurchEvent): EventOccurrence[] {
    return [...event.occurrences].sort((left, right) => left.starts_at.localeCompare(right.starts_at));
  }

  private primaryStartDate(event: ChurchEvent): Date {
    const occurrence = this.primaryOccurrence(event);
    return new Date(occurrence?.starts_at || event.created_at);
  }

  occurrenceRegistered(occurrence: EventOccurrence | null): number {
    return occurrence?.registration_count || 0;
  }

  occurrenceFillPercent(occurrence: EventOccurrence | null): number {
    if (!occurrence?.capacity) return 0;
    return Math.min(100, Math.round((occurrence.registration_count / occurrence.capacity) * 100));
  }

  occurrenceFillClass(occurrence: EventOccurrence | null): string {
    if (occurrence?.capacity && occurrence.registration_count >= occurrence.capacity) return 'full';
    return this.occurrenceFillPercent(occurrence) >= 85 ? 'warn' : '';
  }

  occurrenceRemaining(occurrence: EventOccurrence | null): number | null {
    if (!occurrence?.capacity) return null;
    return Math.max(0, occurrence.capacity - occurrence.registration_count);
  }

  occurrenceCapacityLabel(occurrence: EventOccurrence | null): string {
    if (!occurrence) return 'Libre';
    return occurrence.capacity ? `${this.formatNumber(occurrence.registration_count)}/${this.formatNumber(occurrence.capacity)}` : 'Libre';
  }

  registrationCountLabel(count: number, capacity: number | null): string {
    const total = capacity ? `${this.formatNumber(count)}/${this.formatNumber(capacity)}` : this.formatNumber(count);
    return `${total} ${count > 1 ? 'inscrits' : 'inscrit'}`;
  }

  occurrenceLocation(event: ChurchEvent, occurrence: EventOccurrence | null): string {
    return occurrence?.location || event.location || this.scopeLabel(event);
  }

  occurrenceTimeRange(event: ChurchEvent, occurrence: EventOccurrence | null): string {
    return occurrence ? this.formatTimeRange(occurrence.starts_at, occurrence.ends_at, event.timezone) : 'Horaire à définir';
  }

  peopleLabel(event: ChurchEvent): string {
    const occurrence = this.primaryOccurrence(event);
    if (event.status === 'DRAFT') return 'Aucun inscrit pour l’instant';
    if (event.status === 'CANCELLED') return 'Inscriptions clôturées';
    if (event.status === 'ARCHIVED') return 'Événement archivé';
    if (!occurrence || occurrence.registration_mode === 'DISABLED') return 'Entrée libre';
    if (event.status === 'COMPLETED') {
      return `${this.formatNumber(occurrence.attendance_count)} ${occurrence.attendance_count > 1 ? 'présents' : 'présent'}`;
    }
    return `${this.formatNumber(occurrence.registration_count)} ${occurrence.registration_count > 1 ? 'inscrits' : 'inscrit'}`;
  }

  canShowCardAction(event: ChurchEvent, action: 'registrations' | 'checkin'): boolean {
    const occurrence = this.primaryOccurrence(event);
    if (!occurrence) return false;
    if (action === 'registrations') {
      return (event.status === 'PUBLISHED' || event.status === 'IN_PROGRESS') && occurrence.registration_mode !== 'DISABLED';
    }
    return (event.status === 'PUBLISHED' || event.status === 'IN_PROGRESS') && occurrence.checkin_mode !== 'DISABLED';
  }

  handleCardAction(event: ChurchEvent, action: 'open' | 'publish' | 'registrations' | 'checkin' | 'report' | 'archive'): void {
    if (action === 'open') return this.openDetails(event);
    if (action === 'publish') return this.changeListEventStatus(event, 'PUBLISHED');
    if (action === 'archive') return this.changeListEventStatus(event, 'ARCHIVED');
    if (action === 'registrations') return this.openDetails(event, 'registrations');
    if (action === 'checkin') return this.openDetails(event, 'checkin');
    this.openDetails(event, 'statistics');
  }

  handleAttention(item: AttentionItem): void {
    const event = this.events.find((itemEvent) => itemEvent.id === item.eventId);
    if (!event) return;
    if (item.actionType === 'publish') this.changeListEventStatus(event, 'PUBLISHED');
    else if (item.actionType === 'archive') this.changeListEventStatus(event, 'ARCHIVED');
    else if (item.actionType === 'registrations') this.openDetails(event, 'registrations');
    else if (item.actionType === 'checkin') this.openDetails(event, 'checkin');
    else if (item.actionType === 'report') this.openDetails(event, 'statistics');
    else this.openDetails(event);
  }

  openDetails(event: ChurchEvent, section?: DrawerSection): void {
    this.errorMessage = '';
    this.pendingDrawerSection = section || null;
    if (this.eventId === event.id) {
      this.applyPendingDrawerSection();
      return;
    }
    this.showCreate = false;
    this.syncBodyLock();
    void this.router.navigate(
      ['/events', event.id],
      section ? { state: { drawerSection: section } } : {},
    );
  }

  closeDrawer(): void {
    this.closeScanner();
    this.scanResult = null;
    this.selfCheckinQr = '';
    this.showSeriesEdit = false;
    this.showOccurrenceEdit = false;
    this.pendingDrawerSection = null;
    if (this.eventId) void this.router.navigate(['/events']);
  }

  closeComposer(): void {
    this.showCreate = false;
    this.errorMessage = '';
    this.syncBodyLock();
  }

  closeTopDrawer(): void {
    if (this.showCreate) {
      this.closeComposer();
      return;
    }
    if (this.eventId) this.closeDrawer();
  }

  openComposer(): void {
    this.errorMessage = '';
    this.pendingDrawerSection = null;
    const open = () => {
      this.initializeComposer();
      this.showCreate = true;
      this.syncBodyLock();
    };
    if (this.eventId) void this.router.navigate(['/events'], { replaceUrl: true }).then(open);
    else open();
  }

  private initializeComposer(): void {
    const start = this.nextSundayAt(9);
    const end = new Date(start);
    end.setHours(11, 0, 0, 0);
    const churchId = this.defaultChurchId || this.churches[0]?.church_id || '';
    this.eventForm.reset({
      title: '',
      description: '',
      category: 'Culte',
      scope: 'CHURCH',
      church_id: churchId,
      campus_id: '',
      included_church_ids: [],
      location: '',
      timezone: this.localTimezone,
      starts_at: this.toLocalDateInput(start),
      ends_at: this.toLocalDateInput(end),
      registration_mode: 'REQUIRED',
      capacity: '150',
      waitlist_enabled: true,
      checkin_mode: 'SELF',
      checkin_opens_at: '',
      checkin_closes_at: '',
      recurrence_frequency: 'NONE',
      recurrence_interval: 1,
      recurrence_until: '',
    });
    this.publishOnCreate = false;
  }

  private nextSundayAt(hour: number): Date {
    const date = new Date();
    let delta = (7 - date.getDay()) % 7;
    if (delta === 0 && date.getHours() >= hour) delta = 7;
    date.setDate(date.getDate() + delta);
    date.setHours(hour, 0, 0, 0);
    return date;
  }

  onScopeChange(): void {
    const scope = this.eventForm.controls.scope.value;
    if (scope === 'CHURCH' && !this.eventForm.controls.church_id.value) {
      this.eventForm.controls.church_id.setValue(this.defaultChurchId || this.churches[0]?.church_id || '');
    }
    if (scope === 'CAMPUS' && !this.eventForm.controls.campus_id.value) {
      this.eventForm.controls.campus_id.setValue(this.availableCampuses[0]?.campus_id || '');
    }
  }

  onChurchChange(): void {
    const campusId = this.eventForm.controls.campus_id.value;
    if (campusId && !this.availableCampuses.some((campus) => campus.campus_id === campusId)) {
      this.eventForm.controls.campus_id.setValue('');
    }
  }

  onRegistrationModeChange(): void {
    if (this.eventForm.controls.registration_mode.value === 'DISABLED') {
      if (this.eventForm.controls.checkin_mode.value === 'REGISTRATION') {
        this.eventForm.controls.checkin_mode.setValue('DISABLED');
      }
      this.eventForm.controls.waitlist_enabled.setValue(false);
    }
  }

  toggleIncludedChurch(churchId: string, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    const control = this.eventForm.controls.included_church_ids;
    const current = control.value || [];
    control.setValue(checked ? [...new Set([...current, churchId])] : current.filter((id) => id !== churchId));
  }

  createEvent(): void {
    if (this.eventForm.invalid) return;
    const form = this.eventForm.getRawValue();
    if (form.scope === 'CHURCH' && !form.church_id) {
      this.setError('Aucune église active n’est associée à votre compte.');
      return;
    }
    if (form.scope === 'CAMPUS' && !form.campus_id) {
      this.setError('Sélectionnez un campus pour cet événement.');
      return;
    }
    if (form.recurrence_frequency !== 'NONE' && !form.recurrence_until) {
      this.setError('Sélectionnez une date de fin pour la récurrence.');
      return;
    }
    if (form.checkin_mode === 'REGISTRATION' && form.registration_mode === 'DISABLED') {
      this.setError('Le pointage par inscription nécessite des inscriptions activées.');
      return;
    }
    const payload: EventWriteRequest = {
      scope: form.scope!,
      ...(form.scope === 'CHURCH' ? { church_id: form.church_id! } : {}),
      ...(form.scope === 'CAMPUS' ? { campus_id: form.campus_id! } : {}),
      ...(form.scope === 'ORGANIZATION' ? { included_church_ids: form.included_church_ids || [] } : {}),
      title: form.title!,
      description: form.description || '',
      category: form.category || '',
      location: form.location || '',
      timezone: form.timezone || this.localTimezone,
      starts_at: form.starts_at!,
      ends_at: form.ends_at!,
      occurrence_location: form.location || '',
      registration_mode: form.registration_mode!,
      capacity: form.capacity ? Number(form.capacity) : null,
      waitlist_enabled: form.waitlist_enabled || false,
      checkin_mode: form.checkin_mode!,
      checkin_opens_at: form.checkin_opens_at || null,
      checkin_closes_at: form.checkin_closes_at || null,
      recurrence_frequency: form.recurrence_frequency!,
      recurrence_interval: Number(form.recurrence_interval),
      recurrence_until: form.recurrence_until || null,
    };
    this.saving = true;
    this.errorMessage = '';
    this.eventsApi.create(payload).subscribe({
      next: (created) => {
        this.loadEvents();
        if (this.publishOnCreate) {
          this.eventsApi.changeStatus(created.id, 'PUBLISHED').subscribe({
            next: () => {
              this.finishCreate(created.id, 'Événement créé et publié.');
            },
            error: (error) => {
              this.finishCreate(created.id, 'Événement créé en brouillon; publication impossible.');
              this.setError(error);
            },
          });
        } else {
          this.finishCreate(created.id, 'Événement créé en brouillon.');
        }
      },
      error: (error) => {
        this.saving = false;
        this.setError(error);
      },
    });
  }

  private finishCreate(eventId: string, message: string): void {
    this.saving = false;
    this.showCreate = false;
    this.syncBodyLock();
    this.flash(message);
    this.loadEvents();
    void this.router.navigate(['/events', eventId]);
  }

  loadEvents(): void {
    this.loading = true;
    this.eventsApi.list().subscribe({
      next: (items) => {
        this.events = items;
        this.loading = false;
      },
      error: (error) => {
        this.loading = false;
        this.setError(error);
      },
    });
  }

  loadEvent(): void {
    if (!this.eventId) return;
    this.drawerLoading = true;
    this.statistics = null;
    this.errorMessage = '';
    this.eventsApi.get(this.eventId).subscribe({
      next: (event) => {
        this.event = event;
        this.drawerLoading = false;
        const previousId = this.selectedOccurrence?.id;
        this.selectedOccurrence = event.occurrences.find((occurrence) => occurrence.id === previousId)
          || this.primaryOccurrence(event);
        if (this.selectedOccurrence) this.loadOccurrenceData();
        this.applyPendingDrawerSection();
      },
      error: (error) => {
        this.drawerLoading = false;
        this.setError(error);
      },
    });
  }

  selectOccurrence(occurrence: EventOccurrence): void {
    this.selectedOccurrence = occurrence;
    this.scanResult = null;
    this.selfCheckinQr = '';
    this.showOccurrenceEdit = false;
    this.loadOccurrenceData();
  }

  loadOccurrenceData(): void {
    if (!this.eventId || !this.selectedOccurrence) return;
    const occurrenceId = this.selectedOccurrence.id;
    this.registrations = [];
    this.attendances = [];
    this.eventsApi.listRegistrations(this.eventId, occurrenceId).subscribe({
      next: (items) => this.registrations = items,
      error: (error) => this.setError(error),
    });
    this.eventsApi.listAttendances(this.eventId, occurrenceId).subscribe({
      next: (items) => this.attendances = items,
      error: (error) => this.setError(error),
    });
  }

  openSeriesEditor(): void {
    if (!this.event) return;
    const upcoming = this.event.occurrences.find((occurrence) => occurrence.status === 'DRAFT' || occurrence.status === 'PUBLISHED');
    this.seriesForm.reset({
      title: this.event.title,
      description: this.event.description,
      category: this.event.category,
      location: this.event.location,
      starts_at: upcoming ? this.toLocalInput(upcoming.starts_at, this.event.timezone) : '',
      ends_at: upcoming ? this.toLocalInput(upcoming.ends_at, this.event.timezone) : '',
      occurrence_location: upcoming?.location || '',
    });
    this.showSeriesEdit = true;
  }

  saveSeries(): void {
    if (!this.eventId || this.seriesForm.invalid) return;
    const futureCount = this.event?.occurrences.filter((occurrence) => occurrence.starts_at >= new Date().toISOString() && (occurrence.status === 'DRAFT' || occurrence.status === 'PUBLISHED')).length || 0;
    if (!window.confirm(`Appliquer ces changements aux ${futureCount} occurrence(s) future(s) ?`)) return;
    const form = this.seriesForm.getRawValue();
    const eventChanges: Partial<ChurchEvent> = {
      title: form.title!,
      description: form.description || '',
      category: form.category || '',
      location: form.location || '',
    };
    const occurrenceChanges = form.starts_at && form.ends_at ? {
      starts_at: form.starts_at,
      ends_at: form.ends_at,
      location: form.occurrence_location || '',
    } : undefined;
    this.saving = true;
    this.eventsApi.updateSeries(this.eventId, {
      confirm_future: true,
      event: eventChanges,
      ...(occurrenceChanges ? { occurrence: occurrenceChanges } : {}),
    }).subscribe({
      next: ({ occurrences_updated }) => {
        this.saving = false;
        this.showSeriesEdit = false;
        this.flash(`Série mise à jour (${occurrences_updated} séance(s) modifiée(s)).`);
        this.loadEvent();
        this.loadEvents();
      },
      error: (error) => {
        this.saving = false;
        this.setError(error);
      },
    });
  }

  openOccurrenceEditor(): void {
    if (!this.selectedOccurrence) return;
    this.occurrenceForm.reset({
      starts_at: this.toLocalInput(this.selectedOccurrence.starts_at, this.event?.timezone),
      ends_at: this.toLocalInput(this.selectedOccurrence.ends_at, this.event?.timezone),
      location: this.selectedOccurrence.location,
    });
    this.showOccurrenceEdit = true;
  }

  saveOccurrence(): void {
    if (!this.eventId || !this.selectedOccurrence || this.occurrenceForm.invalid) return;
    const form = this.occurrenceForm.getRawValue();
    this.saving = true;
    this.eventsApi.updateOccurrence(this.eventId, this.selectedOccurrence.id, {
      starts_at: form.starts_at!,
      ends_at: form.ends_at!,
      location: form.location || '',
    }).subscribe({
      next: () => {
        this.saving = false;
        this.showOccurrenceEdit = false;
        this.flash('Séance modifiée sans altérer les autres séances.');
        this.loadEvent();
        this.loadEvents();
      },
      error: (error) => {
        this.saving = false;
        this.setError(error);
      },
    });
  }

  cancelAttendee(registration: EventRegistration): void {
    if (!window.confirm(`Annuler l’inscription de ${registration.attendee_name} ?`)) return;
    this.eventsApi.cancelRegistration(registration.id).subscribe({
      next: () => {
        this.flash('Inscription annulée; l’historique est conservé.');
        this.loadEvent();
        this.loadEvents();
      },
      error: (error) => this.setError(error),
    });
  }

  correctAttendance(attendance: EventAttendance): void {
    const reason = window.prompt(`Motif obligatoire pour corriger la présence de ${attendance.attendee_name} :`);
    if (!reason?.trim()) return;
    this.eventsApi.correctAttendance(attendance.id, 'REVOKED', reason.trim()).subscribe({
      next: () => {
        this.flash('Correction enregistrée avec son motif.');
        this.loadEvent();
        this.loadEvents();
      },
      error: (error) => this.setError(error),
    });
  }

  loadStatistics(): void {
    if (!this.eventId) return;
    this.eventsApi.statistics(this.eventId).subscribe({
      next: (data) => {
        this.statistics = data;
        this.scrollToDrawerSection('statistics');
      },
      error: (error) => this.setError(error),
    });
  }

  changeEventStatus(status: string, confirm = false): void {
    if (!this.eventId) return;
    if (confirm && !window.confirm('Annuler la série ? Les inscriptions et présences existantes seront conservées.')) return;
    this.eventsApi.changeStatus(this.eventId, status, confirm).subscribe({
      next: () => {
        this.flash('Statut de l’événement mis à jour.');
        this.loadEvent();
        this.loadEvents();
      },
      error: (error) => this.setError(error),
    });
  }

  changeListEventStatus(event: ChurchEvent, status: string, confirm = false): void {
    if (confirm && !window.confirm('Annuler la série ? Les inscriptions et présences existantes seront conservées.')) return;
    this.eventsApi.changeStatus(event.id, status, confirm).subscribe({
      next: () => {
        this.flash('Statut de l’événement mis à jour.');
        this.loadEvents();
        if (this.eventId === event.id) this.loadEvent();
      },
      error: (error) => this.setError(error),
    });
  }

  cancelOccurrence(): void {
    if (!this.eventId || !this.selectedOccurrence || !window.confirm('Annuler uniquement cette séance ?')) return;
    this.eventsApi.changeOccurrenceStatus(this.eventId, this.selectedOccurrence.id, 'CANCELLED', true).subscribe({
      next: () => {
        this.flash('Séance annulée; son historique est conservé.');
        this.loadEvent();
        this.loadEvents();
      },
      error: (error) => this.setError(error),
    });
  }

  generateOccurrences(): void {
    if (!this.eventId || !window.confirm('Générer au maximum 50 prochaines séances ?')) return;
    this.eventsApi.generateOccurrences(this.eventId, 50).subscribe({
      next: (items) => {
        this.flash(`${items.length} séance(s) générée(s).`);
        this.loadEvent();
        this.loadEvents();
      },
      error: (error) => this.setError(error),
    });
  }

  toggleScanner(): void {
    if (this.scannerOpen) {
      this.closeScanner();
      return;
    }
    this.scannerOpen = true;
    this.scanResult = null;
    window.setTimeout(() => {
      if (!this.video) return;
      this.reader.decodeFromVideoDevice(undefined, this.video.nativeElement, (result) => {
        if (!result) return;
        this.scanCode = result.getText();
        this.closeScanner();
        this.scanCodeValue();
      }).then((controls) => {
        this.scannerControls = controls;
      }).catch((error: unknown) => {
        this.scannerOpen = false;
        this.setError(error);
      });
    });
  }

  private closeScanner(): void {
    this.scannerControls?.stop();
    this.scannerControls = undefined;
    this.scannerOpen = false;
  }

  scanCodeValue(): void {
    if (!this.scanCode.trim() || !this.selectedOccurrence) return;
    this.eventsApi.scan(this.scanCode.trim(), this.selectedOccurrence.id).subscribe({
      next: (result) => {
        this.scanResult = result;
        this.errorMessage = '';
      },
      error: (error) => {
        this.scanResult = null;
        this.setError(error);
      },
    });
  }

  confirmAttendance(registrationId: string): void {
    const reason = window.prompt('Motif obligatoire si le pointage est hors fenêtre. Laissez vide sinon :') || '';
    this.eventsApi.confirmCheckIn(registrationId, this.scanCode.trim(), reason).subscribe({
      next: (result) => {
        this.flash(result.detail);
        this.scanResult = null;
        this.loadEvent();
        this.loadEvents();
      },
      error: (error) => this.setError(error),
    });
  }

  makeSelfCheckinQr(): void {
    if (!this.eventId || !this.selectedOccurrence) return;
    this.eventsApi.createSelfCheckInQr(this.eventId, this.selectedOccurrence.id).subscribe({
      next: async ({ token }) => {
        if (!this.eventId || !this.selectedOccurrence) return;
        const target = `${window.location.origin}/event-self-checkin/${this.eventId}/${this.selectedOccurrence.id}?token=${encodeURIComponent(token)}`;
        try {
          this.selfCheckinQr = await QRCode.toDataURL(target, { width: 260, margin: 1 });
        } catch (error) {
          this.setError(error);
        }
      },
      error: (error) => this.setError(error),
    });
  }

  runDrawerPrimaryAction(): void {
    const event = this.event;
    if (!event) return;
    if (event.status === 'DRAFT') return this.changeEventStatus('PUBLISHED');
    if (event.status === 'COMPLETED') {
      this.loadStatistics();
      return;
    }
    if (event.status === 'CANCELLED') return this.changeEventStatus('ARCHIVED');
    if (event.status === 'ARCHIVED') return this.closeDrawer();
    const occurrence = this.selectedOccurrence || this.primaryOccurrence(event);
    if (occurrence?.checkin_mode !== 'DISABLED') {
      this.scrollToDrawerSection('checkin');
      return;
    }
    if (occurrence?.registration_mode !== 'DISABLED') {
      this.scrollToDrawerSection('registrations');
      return;
    }
    this.closeDrawer();
    this.calendarView = true;
  }

  get drawerPrimaryLabel(): string {
    const event = this.event;
    if (!event) return 'Fermer';
    if (event.status === 'DRAFT') return "Publier l'événement";
    if (event.status === 'COMPLETED') return 'Voir le bilan';
    if (event.status === 'CANCELLED') return "Archiver l'événement";
    if (event.status === 'ARCHIVED') return 'Fermer le dossier';
    const occurrence = this.selectedOccurrence || this.primaryOccurrence(event);
    if (occurrence?.checkin_mode !== 'DISABLED') return 'Ouvrir le pointage';
    if (occurrence?.registration_mode !== 'DISABLED') return 'Voir les inscriptions';
    return 'Voir le calendrier';
  }

  get drawerPrimaryIcon(): string {
    const event = this.event;
    if (!event) return 'i-close';
    if (event.status === 'DRAFT') return 'i-check-circle';
    if (event.status === 'COMPLETED') return 'i-file';
    if (event.status === 'CANCELLED') return 'i-archive';
    if (event.status === 'ARCHIVED') return 'i-close';
    const occurrence = this.selectedOccurrence || this.primaryOccurrence(event);
    if (occurrence?.checkin_mode !== 'DISABLED') return 'i-qr';
    if (occurrence?.registration_mode !== 'DISABLED') return 'i-ticket';
    return 'i-calendar';
  }

  get drawerPrimaryIsSecondary(): boolean {
    return this.event?.status === 'ARCHIVED';
  }

  get drawerPublicVisible(): boolean {
    return !!this.event && (this.event.status === 'PUBLISHED' || this.event.status === 'IN_PROGRESS');
  }

  get drawerSubtitle(): string {
    const event = this.event;
    const occurrence = this.selectedOccurrence || (event ? this.primaryOccurrence(event) : null);
    if (!event || !occurrence) return 'Chargement du dossier…';
    return `${this.formatLongDate(occurrence.starts_at, event.timezone)} · ${this.formatTimeRange(occurrence.starts_at, occurrence.ends_at, event.timezone)}`;
  }

  get drawerRegistrationsBadge(): number {
    return this.selectedOccurrence?.registration_count || 0;
  }

  get registrationsSectionFillClass(): string {
    return this.occurrenceFillClass(this.selectedOccurrence);
  }

  get registrationsSectionPercent(): number {
    return this.occurrenceFillPercent(this.selectedOccurrence);
  }

  get registrationsSectionRemaining(): string {
    const remaining = this.occurrenceRemaining(this.selectedOccurrence);
    if (remaining === null) return 'Sans limite';
    return remaining === 0 ? 'Complet' : `${this.formatNumber(remaining)} ${remaining === 1 ? 'place restante' : 'places restantes'}`;
  }

  get includedChurchNames(): string[] {
    const event = this.event;
    if (!event) return [];
    if (event.included_churches.length) return event.included_churches.map((church) => church.name);
    return this.churches.map((church) => church.name);
  }

  scrollToDrawerSection(section: DrawerSection): void {
    window.setTimeout(() => {
      const id = section === 'registrations' ? 'drawerRegistrationsSection'
        : section === 'checkin' ? 'drawerCheckinSection'
          : section === 'statistics' ? 'drawerStatisticsSection'
            : 'drawerOccurrencesSection';
      const container = this.drawerBody?.nativeElement;
      const target = container?.querySelector<HTMLElement>(`#${id}`) || document.getElementById(id);
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
  }

  private readDrawerSectionState(): DrawerSection | null {
    const state = window.history.state as { drawerSection?: DrawerSection } | null;
    const section = state?.drawerSection;
    if (!section) return null;
    window.history.replaceState({ ...(state || {}), drawerSection: null }, '');
    return section;
  }

  private applyPendingDrawerSection(): void {
    const section = this.pendingDrawerSection;
    this.pendingDrawerSection = null;
    if (!section) return;
    if (section === 'statistics') {
      this.loadStatistics();
      return;
    }
    this.scrollToDrawerSection(section);
  }

  copyRegistrationLink(event: ChurchEvent): void {
    this.copyToClipboard(this.registrationUrl(event), 'lien d’inscription');
  }

  registrationUrl(event: ChurchEvent): string {
    return `${window.location.origin}/event-registration/${event.id}`;
  }

  copyToClipboard(value: string, label: string): void {
    if (!value) {
      this.setError(`Aucun ${label} renseigné.`);
      return;
    }
    const success = () => this.flash(`${label} copié.`);
    const failure = () => this.setError(`Impossible de copier ${label}.`);
    if (!navigator.clipboard) {
      this.copyWithFallback(value, success, failure);
      return;
    }
    navigator.clipboard.writeText(value).then(success).catch(() => this.copyWithFallback(value, success, failure));
  }

  private copyWithFallback(value: string, success: () => void, failure: () => void): void {
    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      if (document.execCommand('copy')) success();
      else failure();
    } catch {
      failure();
    } finally {
      document.body.removeChild(textarea);
    }
  }

  statusLabel(status: string): string {
    return ({
      DRAFT: 'Brouillon',
      PUBLISHED: 'Publié',
      IN_PROGRESS: 'En cours',
      COMPLETED: 'Terminé',
      CANCELLED: 'Annulé',
      ARCHIVED: 'Archivé',
    } as Record<string, string>)[status] || status;
  }

  statusClass(status: string): string {
    return ({
      DRAFT: 'draft',
      PUBLISHED: 'published',
      IN_PROGRESS: 'live',
      COMPLETED: 'completed',
      CANCELLED: 'cancelled',
      ARCHIVED: 'archived',
    } as Record<string, string>)[status] || 'archived';
  }

  categoryClass(category: string): string {
    const normalized = this.normalize(category).replace(/\s+/g, '');
    const classes: Record<string, string> = {
      culte: 'culte',
      louange: 'louange',
      formation: 'formation',
      jeunesse: 'jeunesse',
      communaute: 'communaute',
      priere: 'priere',
    };
    return classes[normalized] || 'default';
  }

  recurrenceLabel(value: string): string {
    return ({
      NONE: 'Séance unique',
      DAILY: 'Chaque jour',
      WEEKLY: 'Chaque semaine',
      MONTHLY: 'Chaque mois',
    } as Record<string, string>)[value] || 'Séance unique';
  }

  recurrenceShort(value: string): string {
    return ({
      DAILY: 'Quotidien',
      WEEKLY: 'Hebdo',
      MONTHLY: 'Mensuel',
    } as Record<string, string>)[value] || '';
  }

  registrationModeLabel(value: string | null | undefined): string {
    return ({
      DISABLED: 'Sans inscription',
      OPTIONAL: 'Inscription facultative',
      REQUIRED: 'Inscription requise',
    } as Record<string, string>)[value || ''] || 'Sans inscription';
  }

  checkinModeLabel(value: string | null | undefined): string {
    return ({
      DISABLED: 'Pointage désactivé',
      REGISTRATION: 'Pointage sur inscription',
      SELF: 'Auto-pointage QR',
    } as Record<string, string>)[value || ''] || 'Pointage désactivé';
  }

  registrationLabel(status: string): string {
    return ({
      CONFIRMED: 'Confirmée',
      WAITLISTED: 'Liste d’attente',
      OFFERED: 'Place proposée',
      CANCELLED: 'Annulée',
      DECLINED: 'Refusée',
      EXPIRED: 'Expirée',
    } as Record<string, string>)[status] || status;
  }

  registrationStatusClass(status: string): string {
    return status.toLowerCase();
  }

  attendanceStatusClass(state: string): string {
    return state === 'PRESENT' ? 'present' : 'revoked';
  }

  scanResultClass(result: string): string {
    return result.toLowerCase();
  }

  scopeLabel(event: ChurchEvent): string {
    if (event.scope === 'ORGANIZATION') return "Toute l'organisation";
    if (event.scope === 'CAMPUS') return event.campus_name || 'Campus';
    return event.church_name || 'Église';
  }

  scopeIcon(event: ChurchEvent): string {
    if (event.scope === 'ORGANIZATION') return 'i-users';
    if (event.scope === 'CAMPUS') return 'i-map-pin';
    return 'i-home';
  }

  scopeDetail(event: ChurchEvent): string {
    if (event.scope === 'ORGANIZATION') {
      return event.included_churches.length
        ? event.included_churches.map((church) => church.name).join(', ')
        : 'Toutes les églises';
    }
    return this.scopeLabel(event);
  }

  initials(name: string): string {
    return (name || '?')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join('');
  }

  formatNumber(value: number | null | undefined): string {
    return new Intl.NumberFormat('fr-FR').format(Number(value) || 0);
  }

  formatTime(value: string | null | undefined, timezone: string | null | undefined): string {
    return this.formatInTimezone(value, timezone, { hour: '2-digit', minute: '2-digit', hour12: false });
  }

  formatTimeRange(start: string | null | undefined, end: string | null | undefined, timezone: string | null | undefined): string {
    const startLabel = this.formatTime(start, timezone);
    const endLabel = this.formatTime(end, timezone);
    return startLabel && endLabel ? `${startLabel} – ${endLabel}` : startLabel || endLabel || 'Horaire à définir';
  }

  formatLongDate(value: string | null | undefined, timezone: string | null | undefined): string {
    return this.capitalize(this.formatInTimezone(value, timezone, {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    }));
  }

  formatDateTime(value: string | null | undefined, timezone: string | null | undefined): string {
    return this.formatInTimezone(value, timezone, {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
    });
  }

  formatShortDateWithWeekday(value: string | null | undefined, timezone: string | null | undefined): string {
    return this.capitalize(this.formatInTimezone(value, timezone, {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
    }));
  }

  formatDateShort(value: string | null | undefined, timezone: string | null | undefined): string {
    return this.capitalize(this.formatInTimezone(value, timezone, {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
    }));
  }

  formatMonthShort(value: string | null | undefined, timezone: string | null | undefined): string {
    return this.formatInTimezone(value, timezone, { month: 'short' }).replace('.', '').toUpperCase();
  }

  formatWeekdayShort(value: string | null | undefined, timezone: string | null | undefined): string {
    return this.formatInTimezone(value, timezone, { weekday: 'short' });
  }

  formatDayNumber(value: string | null | undefined, timezone: string | null | undefined): string {
    return this.formatInTimezone(value, timezone, { day: '2-digit' });
  }

  relativeDayLabel(value: string | null | undefined, timezone: string | null | undefined): string {
    const date = this.parseDate(value);
    if (!date) return '';
    const timezoneKey = this.dateKeyInTimezone(value!, timezone);
    const todayKey = this.dateKeyInTimezone(this.now.toISOString(), timezone);
    const tomorrowKey = this.dateKeyInTimezone(new Date(this.now.getTime() + 86400000).toISOString(), timezone);
    if (timezoneKey === todayKey) return "Aujourd'hui";
    if (timezoneKey === tomorrowKey) return 'Demain';
    return `${this.formatWeekdayShort(value, timezone)} ${date.getDate()} ${this.formatMonthShort(value, timezone)}`;
  }

  private formatMonthYear(year: number, monthIndex: number): string {
    return this.capitalize(new Intl.DateTimeFormat('fr-FR', {
      month: 'long', year: 'numeric', timeZone: 'UTC',
    }).format(new Date(Date.UTC(year, monthIndex, 1))));
  }

  private formatInTimezone(
    value: string | null | undefined,
    timezone: string | null | undefined,
    options: Intl.DateTimeFormatOptions,
  ): string {
    const date = this.parseDate(value);
    if (!date) return '';
    try {
      return new Intl.DateTimeFormat('fr-FR', { ...options, timeZone: timezone || 'UTC' }).format(date);
    } catch {
      return new Intl.DateTimeFormat('fr-FR', options).format(date);
    }
  }

  private parseDate(value: string | null | undefined): Date | null {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  private dateKeyInTimezone(value: string, timezone: string | null | undefined): string {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone || 'UTC',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(new Date(value));
      const part = (type: string) => parts.find((item) => item.type === type)?.value || '';
      return `${part('year')}-${part('month')}-${part('day')}`;
    } catch {
      const date = new Date(value);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    }
  }

  private matchesScope(event: ChurchEvent): boolean {
    if (!this.scopeFilter) return true;
    if (this.scopeFilter === 'ORGANIZATION') return event.scope === 'ORGANIZATION';
    if (this.scopeFilter.startsWith('CHURCH:')) {
      const churchId = this.scopeFilter.slice('CHURCH:'.length);
      if (event.scope === 'CHURCH') return event.church === churchId;
      if (event.scope === 'ORGANIZATION') {
        return !event.included_churches.length || event.included_churches.some((church) => church.church_id === churchId);
      }
      return false;
    }
    if (this.scopeFilter.startsWith('CAMPUS:')) {
      return event.scope === 'CAMPUS' && event.campus === this.scopeFilter.slice('CAMPUS:'.length);
    }
    return true;
  }

  private matchesSearch(event: ChurchEvent): boolean {
    if (!this.search.trim()) return true;
    const haystack = this.normalize([
      event.title,
      event.description,
      event.category,
      event.location,
      event.church_name,
      event.campus_name,
      event.scope,
      ...event.included_churches.map((church) => church.name),
    ].join(' '));
    return haystack.includes(this.normalize(this.search));
  }

  private statusSummary(events: ChurchEvent[]): string {
    if (!events.length) return 'Aucun résultat';
    const order = ['PUBLISHED', 'IN_PROGRESS', 'DRAFT', 'COMPLETED', 'CANCELLED', 'ARCHIVED'];
    const labels: Record<string, string> = {
      PUBLISHED: 'publié',
      IN_PROGRESS: 'en cours',
      DRAFT: 'brouillon',
      COMPLETED: 'terminé',
      CANCELLED: 'annulé',
      ARCHIVED: 'archivé',
    };
    return order
      .filter((status) => events.some((event) => event.status === status))
      .map((status) => {
        const count = events.filter((event) => event.status === status).length;
        const label = labels[status];
        const plural = count > 1 && !label.includes('cours') ? 's' : '';
        return `${count} ${label}${plural}`;
      })
      .join(' · ');
  }

  private normalize(value: string): string {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  private capitalize(value: string): string {
    return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
  }

  private toLocalInput(value: string, timezone = 'UTC'): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(value));
    const part = (type: string) => parts.find((item) => item.type === type)?.value || '';
    return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`;
  }

  private toLocalDateInput(date: Date): string {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  }

  private syncBodyLock(): void {
    document.body.classList.toggle('events-drawer-open', !!this.eventId || this.showCreate);
  }

  private setError(error: unknown): void {
    this.errorMessage = this.errorText(error);
    this.flash(this.errorMessage, 'error');
  }

  private flash(message: string, tone: 'success' | 'error' = 'success'): void {
    this.toastMessage = message;
    this.toastTone = tone;
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastMessage = '';
    }, 3400);
    if (tone === 'success') {
      this.successMessage = message;
      this.errorMessage = '';
    }
  }

  private errorText(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      const body = error.error as Record<string, unknown> | string | null;
      if (typeof body === 'string') return body;
      if (body && typeof body === 'object') {
        if (typeof body['detail'] === 'string') return body['detail'];
        return Object.entries(body)
          .map(([key, value]) => `${key} : ${Array.isArray(value) ? value.join(', ') : value}`)
          .join(' · ');
      }
      return `Erreur API (${error.status}).`;
    }
    return error instanceof Error ? error.message : 'Une erreur inattendue est survenue.';
  }

  trackById(_index: number, event: ChurchEvent): string {
    return event.id;
  }

  trackByOccurrence(_index: number, occurrence: EventOccurrence): string {
    return occurrence.id;
  }

  trackByRegistration(_index: number, registration: EventRegistration): string {
    return registration.id;
  }

  trackByAttendance(_index: number, attendance: EventAttendance): string {
    return attendance.id;
  }

  trackByCalendarCell(index: number): number {
    return index;
  }

  trackByCalendarEntry(_index: number, entry: EventCalendarEntry): string {
    return `${entry.event.id}:${entry.occurrence.id}`;
  }

  trackByMiniCell(index: number): number {
    return index;
  }

  trackByUpcoming(_index: number, item: UpcomingOccurrence): string {
    return `${item.event.id}:${item.occurrence.id}`;
  }

  trackByCategory(_index: number, option: CategoryOption): string {
    return option.value || 'all';
  }

  trackByFilter(_index: number, option: FilterOption): string {
    return option.value || 'all';
  }

  trackByTab(_index: number, tab: { value: EventTab }): string {
    return tab.value;
  }

  trackByDay(_index: number, cell: MiniCalendarCell | EventCalendarCell): string {
    return String(cell.day ?? `blank-${_index}`);
  }
}
