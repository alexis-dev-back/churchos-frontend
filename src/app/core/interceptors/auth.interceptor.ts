import { HttpBackend, HttpClient, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, finalize, map, Observable, shareReplay, switchMap, tap, throwError } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthTokens } from '../models/auth';
import { AuthService } from '../services/auth.service';

let refreshInFlight: Observable<string> | null = null;

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const rawHttp = new HttpClient(inject(HttpBackend));

  const accessToken = auth.getAccessToken();
  const authReq = accessToken
    ? req.clone({ setHeaders: { Authorization: `Bearer ${accessToken}` }, withCredentials: true })
    : req.clone({ withCredentials: true });

  return next(authReq).pipe(
    catchError((error: HttpErrorResponse) => {
      const isAuthRequest = /\/auth\/(login|register|refresh|logout|accept-invitation|select-organization|superadmin\/(confirm-login|change-password))\//.test(req.url);
      if (error.status === 401 && !isAuthRequest) {
        if (!refreshInFlight) {
          refreshInFlight = rawHttp.post<AuthTokens>(`${environment.apiBaseUrl}/auth/refresh/`, {}, { withCredentials: true }).pipe(
            tap((tokens) => auth.updateTokens(tokens)),
            map((tokens) => tokens.access),
            catchError((refreshError: unknown) => {
              auth.clearSession();
              router.navigateByUrl('/login');
              return throwError(() => refreshError);
            }),
            finalize(() => refreshInFlight = null),
            shareReplay({ bufferSize: 1, refCount: false }),
          );
        }
        return refreshInFlight.pipe(switchMap((token) => next(req.clone({ setHeaders: { Authorization: `Bearer ${token}` }, withCredentials: true }))));
      }
      return throwError(() => error);
    }),
  );
};
