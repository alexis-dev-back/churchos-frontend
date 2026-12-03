import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Announcement, AnnouncementWriteRequest, CommunicationContext } from '../models/communication';

@Injectable({ providedIn: 'root' })
export class CommunicationService {
  private readonly apiUrl = `${environment.apiBaseUrl}/communication`;

  constructor(private http: HttpClient) {}

  getContext(): Observable<CommunicationContext> {
    return this.http.get<CommunicationContext>(`${this.apiUrl}/context/`);
  }

  getAnnouncements(status = ''): Observable<Announcement[]> {
    let params = new HttpParams();
    if (status) {
      params = params.set('status', status);
    }
    return this.http.get<Announcement[]>(`${this.apiUrl}/announcements/`, { params });
  }

  createAnnouncement(payload: AnnouncementWriteRequest): Observable<Announcement> {
    return this.http.post<Announcement>(`${this.apiUrl}/announcements/`, payload);
  }

  updateAnnouncement(id: string, payload: AnnouncementWriteRequest): Observable<Announcement> {
    return this.http.patch<Announcement>(`${this.apiUrl}/announcements/${id}/`, payload);
  }

  deleteAnnouncement(id: string): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/announcements/${id}/`);
  }
}
