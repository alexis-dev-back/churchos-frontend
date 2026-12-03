import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import {
  Announcement,
  AnnouncementStatus,
  AnnouncementWriteRequest,
  CommunicationContext,
} from '../../core/models/communication';
import { CommunicationService } from '../../core/services/communication.service';

type AnnouncementFilter = 'ALL' | AnnouncementStatus;

@Component({
  selector: 'app-communication',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './communication.component.html',
})
export class CommunicationComponent implements OnInit {
  announcements: Announcement[] = [];
  context: CommunicationContext | null = null;
  loading = true;
  saving = false;
  errorMessage = '';
  successMessage = '';
  filter: AnnouncementFilter = 'ALL';
  search = '';
  churchFilter = '';
  editorOpen = false;
  editingAnnouncement: Announcement | null = null;
  form = this.emptyForm();

  readonly statuses: Array<{ value: AnnouncementStatus; label: string }> = [
    { value: 'DRAFT', label: 'Brouillon' },
    { value: 'PUBLISHED', label: 'Publiée' },
    { value: 'ARCHIVED', label: 'Archivée' },
  ];

  constructor(private communication: CommunicationService) {}

  ngOnInit(): void {
    this.load();
  }

  get visibleAnnouncements(): Announcement[] {
    const query = this.normalize(this.search.trim());
    return this.announcements
      .filter((announcement) => this.filter === 'ALL' || announcement.status === this.filter)
      .filter((announcement) => !this.churchFilter || announcement.church === this.churchFilter)
      .filter((announcement) => {
        if (!query) return true;
        const searchable = this.normalize([
          announcement.title,
          announcement.body,
          announcement.category,
          announcement.church_name,
          announcement.author_name,
        ].join(' '));
        return searchable.includes(query);
      });
  }

  get churchOptions(): Array<{ id: string; name: string }> {
    const options = new Map<string, string>();
    for (const church of this.context?.churches ?? []) {
      options.set(church.church_id, church.name);
    }
    for (const announcement of this.announcements) {
      if (announcement.church && announcement.church_name) {
        options.set(announcement.church, announcement.church_name);
      }
    }
    return Array.from(options, ([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }

  get draftCount(): number {
    return this.announcements.filter((item) => item.status === 'DRAFT').length;
  }

  get publishedCount(): number {
    return this.announcements.filter((item) => item.status === 'PUBLISHED').length;
  }

  get canCreate(): boolean {
    return Boolean(this.context?.can_manage && this.context.manageable_church_ids.length);
  }

  load(): void {
    this.loading = true;
    this.errorMessage = '';
    this.communication.getContext().subscribe({
      next: (context) => {
        this.context = context;
        this.communication.getAnnouncements().pipe(
          finalize(() => this.loading = false),
        ).subscribe({
          next: (announcements) => this.announcements = announcements,
          error: (error: HttpErrorResponse) => this.errorMessage = this.describeError(error),
        });
      },
      error: (error: HttpErrorResponse) => {
        this.errorMessage = this.describeError(error);
        this.loading = false;
      },
    });
  }

  countFor(filter: AnnouncementFilter): number {
    return filter === 'ALL'
      ? this.announcements.length
      : this.announcements.filter((item) => item.status === filter).length;
  }

  openCreate(): void {
    if (!this.canCreate) return;
    this.editingAnnouncement = null;
    this.form = this.emptyForm();
    this.form.church_id = this.context?.manageable_church_ids[0] ?? '';
    this.editorOpen = true;
    this.clearMessages();
  }

  openEdit(announcement: Announcement): void {
    if (!this.canManage(announcement)) return;
    this.editingAnnouncement = announcement;
    this.form = {
      title: announcement.title,
      body: announcement.body,
      category: announcement.category,
      status: announcement.status,
      church_id: announcement.church ?? '',
    };
    this.editorOpen = true;
    this.clearMessages();
  }

  closeEditor(): void {
    if (this.saving) return;
    this.editorOpen = false;
    this.editingAnnouncement = null;
  }

  save(): void {
    const title = this.form.title.trim();
    const body = this.form.body.trim();
    if (this.saving || !title || !body || !this.form.church_id) return;

    const payload: AnnouncementWriteRequest = {
      scope: 'CHURCH',
      church_id: this.form.church_id,
      title,
      body,
      category: this.form.category.trim(),
      status: this.form.status,
    };
    this.saving = true;
    this.clearMessages();
    const request = this.editingAnnouncement
      ? this.communication.updateAnnouncement(this.editingAnnouncement.id, payload)
      : this.communication.createAnnouncement(payload);
    request.pipe(finalize(() => this.saving = false)).subscribe({
      next: () => {
        this.editorOpen = false;
        this.editingAnnouncement = null;
        this.successMessage = 'L’annonce a été enregistrée.';
        this.load();
      },
      error: (error: HttpErrorResponse) => this.errorMessage = this.describeError(error),
    });
  }

  changeStatus(announcement: Announcement, status: AnnouncementStatus): void {
    if (!this.canManage(announcement)) return;
    this.clearMessages();
    this.communication.updateAnnouncement(announcement.id, {
      scope: 'CHURCH',
      church_id: announcement.church ?? '',
      title: announcement.title,
      body: announcement.body,
      category: announcement.category,
      status,
    }).subscribe({
      next: () => {
        this.successMessage = status === 'PUBLISHED'
          ? 'L’annonce a été publiée.'
          : 'L’annonce a été archivée.';
        this.load();
      },
      error: (error: HttpErrorResponse) => this.errorMessage = this.describeError(error),
    });
  }

  deleteDraft(announcement: Announcement): void {
    if (!this.canManage(announcement) || announcement.status !== 'DRAFT') return;
    if (!window.confirm(`Supprimer le brouillon « ${announcement.title} » ?`)) return;
    this.clearMessages();
    this.communication.deleteAnnouncement(announcement.id).subscribe({
      next: () => {
        this.successMessage = 'Le brouillon a été supprimé.';
        this.load();
      },
      error: (error: HttpErrorResponse) => this.errorMessage = this.describeError(error),
    });
  }

  canManage(announcement: Announcement): boolean {
    return Boolean(
      this.context?.can_manage
      && announcement.church
      && this.context.manageable_church_ids.includes(announcement.church),
    );
  }

  statusLabel(status: AnnouncementStatus): string {
    return this.statuses.find((item) => item.value === status)?.label ?? status;
  }

  formatDate(date: string): string {
    return new Date(date).toLocaleDateString('fr-FR', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }

  private emptyForm(): {
    title: string;
    body: string;
    category: string;
    status: AnnouncementStatus;
    church_id: string;
  } {
    return { title: '', body: '', category: 'Culte', status: 'DRAFT', church_id: '' };
  }

  private normalize(value: string): string {
    return value.toLocaleLowerCase('fr').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  private clearMessages(): void {
    this.errorMessage = '';
    this.successMessage = '';
  }

  private describeError(error: HttpErrorResponse): string {
    const body: unknown = error.error;
    if (body && typeof body === 'object' && 'detail' in body && typeof body.detail === 'string') {
      return body.detail;
    }
    if (body && typeof body === 'object') {
      const messages = Object.entries(body).flatMap(([field, value]) => {
        const values = Array.isArray(value) ? value : [value];
        return values
          .filter((item): item is string => typeof item === 'string')
          .map((message) => `${field}: ${message}`);
      });
      if (messages.length) return messages.join(' ');
    }
    if (typeof error.error === 'string') return error.error;
    return 'Impossible de traiter cette annonce. Réessayez.';
  }
}
