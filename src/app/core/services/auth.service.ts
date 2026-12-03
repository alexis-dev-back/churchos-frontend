import { HttpClient } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable, tap } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthTokens, LoginRequest, LoginResponse, MeResponse, RegisterRequest, SelectOrganizationRequest, SelectOrganizationResponse } from '../models/auth';

const ACCESS_TOKEN_KEY = 'churchos_access_token';
const REFRESH_TOKEN_KEY = 'churchos_refresh_token';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly apiUrl = `${environment.apiBaseUrl}`;

  constructor(private http: HttpClient) {}

  login(payload: LoginRequest): Observable<LoginResponse> {
    return this.http
      .post<LoginResponse>(`${this.apiUrl}/auth/login/`, payload, { withCredentials: true })
      .pipe(tap((response) => {
        if (response.access) this.storeTokens({ access: response.access, refresh: response.refresh });
        else if (response.confirmation_required) this.clearSession();
      }));
  }

  confirmSuperAdminLogin(token: string): Observable<AuthTokens> {
    return this.http
      .post<AuthTokens>(`${this.apiUrl}/auth/superadmin/confirm-login/`, { token }, { withCredentials: true })
      .pipe(tap((response) => this.storeTokens(response)));
  }

  changeSuperAdminPassword(payload: {
    username: string;
    current_password: string;
    new_password: string;
    password_confirmation: string;
  }): Observable<{ detail: string }> {
    return this.http.post<{ detail: string }>(
      `${this.apiUrl}/auth/superadmin/change-password/`,
      payload,
      { withCredentials: true },
    );
  }

  register(payload: RegisterRequest): Observable<AuthTokens> {
    return this.http
      .post<AuthTokens>(`${this.apiUrl}/auth/register/`, payload, { withCredentials: true })
      .pipe(tap((response) => this.storeTokens(response)));
  }

  acceptInvitation(payload: { token: string; email: string; username: string; password: string; password_confirmation: string }): Observable<{ detail: string; member_id: string; status: string }> {
    return this.http.post<{ detail: string; member_id: string; status: string }>(`${this.apiUrl}/auth/accept-invitation/`, payload);
  }

  me(): Observable<MeResponse> {
    return this.http.get<MeResponse>(`${this.apiUrl}/auth/me/`, { withCredentials: true });
  }

  selectOrganization(payload: SelectOrganizationRequest): Observable<SelectOrganizationResponse> {
    return this.http.post<SelectOrganizationResponse>(`${this.apiUrl}/auth/select-organization/`, payload, { withCredentials: true }).pipe(
      tap((response) => {
        if (response.access && response.refresh) {
          this.storeTokens({ access: response.access, refresh: response.refresh });
        }
      }),
    );
  }

  logout(): Observable<void> {
    const refreshToken = this.getRefreshToken();
    return this.http.post<void>(`${this.apiUrl}/auth/logout/`, { refresh: refreshToken }, { withCredentials: true }).pipe(
      tap(() => {
        this.clearSession();
      }),
    );
  }

  clearSession(): void {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    this.removeCookie(ACCESS_TOKEN_KEY);
    this.removeCookie(REFRESH_TOKEN_KEY);
  }

  updateTokens(tokens: AuthTokens): void {
    this.storeTokens(tokens);
  }

  private storeTokens(tokens: AuthTokens): void {
    localStorage.setItem(ACCESS_TOKEN_KEY, tokens.access);
    if (tokens.refresh) {
      localStorage.setItem(REFRESH_TOKEN_KEY, tokens.refresh);
    }
    // Définir aussi des cookies lisibles par JS pour l’interceptor (défense en profondeur,
    // le backend définit également des cookies HttpOnly pour les navigateurs modernes).
    this.setCookie(ACCESS_TOKEN_KEY, tokens.access, 15 / 1440); // 15 minutes
    if (tokens.refresh) {
      this.setCookie(REFRESH_TOKEN_KEY, tokens.refresh, 7); // 7 jours
    }
  }

  private setCookie(name: string, value: string, days: number): void {
    const expires = new Date(Date.now() + days * 86400000).toUTCString();
    document.cookie = `${name}=${value}; expires=${expires}; path=/; SameSite=Lax${environment.production ? '; Secure' : ''}`;
  }

  private removeCookie(name: string): void {
    document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  }

  private getCookie(name: string): string | null {
    const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
    return match ? match[1] : null;
  }

  getAccessToken(): string | null {
    // Privilégier le cookie, fallback localStorage
    return this.getCookie(ACCESS_TOKEN_KEY) || localStorage.getItem(ACCESS_TOKEN_KEY);
  }

  getRefreshToken(): string | null {
    return this.getCookie(REFRESH_TOKEN_KEY) || localStorage.getItem(REFRESH_TOKEN_KEY);
  }

  isAuthenticated(): boolean {
    return !!this.getAccessToken();
  }
}
