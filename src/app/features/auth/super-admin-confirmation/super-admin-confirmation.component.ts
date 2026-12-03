import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';
import { AuthService } from '../../../core/services/auth.service';

@Component({
  selector: 'app-super-admin-confirmation',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <main class="confirmation-shell">
      <section class="confirmation-card">
        <h1>Confirmation de connexion</h1>
        <p>Saisissez le code à 10 chiffres reçu par e-mail (ou affiché dans les logs en local). Il expire après 5 minutes.</p>
        <p class="error" *ngIf="errorMessage" role="alert">{{ errorMessage }}</p>
        <form (ngSubmit)="confirm()">
          <label for="confirmation-token">Lien ou code de confirmation</label>
          <textarea
            id="confirmation-token"
            name="confirmationToken"
            [(ngModel)]="token"
            rows="4"
            autocomplete="off"
            required
          ></textarea>
          <button type="submit" [disabled]="loading || !token.trim()">
            {{ loading ? 'Confirmation...' : 'Confirmer la connexion' }}
          </button>
        </form>
      </section>
    </main>
  `,
  styles: [`
    :host { display: block; }
    .confirmation-shell { min-height: 100vh; display: grid; place-items: center; padding: 24px; background: #0f172a; }
    .confirmation-card { width: min(440px, 100%); padding: 36px 32px; border: 1px solid #334155; border-radius: 16px; background: #1e293b; color: #f1f5f9; }
    h1, .confirmation-card > p { text-align: center; }
    form { display: grid; gap: 12px; margin-top: 24px; }
    label { color: #cbd5e1; font-size: .9rem; }
    textarea { width: 100%; box-sizing: border-box; resize: vertical; padding: 10px; border: 1px solid #475569; border-radius: 8px; background: #0f172a; color: #f1f5f9; font: inherit; overflow-wrap: anywhere; }
    button { min-height: 44px; border: 0; border-radius: 8px; background: #3b82f6; color: white; font: inherit; font-weight: 700; cursor: pointer; }
    button:disabled { opacity: .6; cursor: wait; }
    .error { color: #fca5a5; }
  `],
})
export class SuperAdminConfirmationComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  token = '';
  loading = false;
  errorMessage = '';

  constructor(
    private route: ActivatedRoute,
    private authService: AuthService,
    private router: Router,
  ) {}

  ngOnInit(): void {
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        this.token = params.get('token') ?? '';
        this.errorMessage = '';
      });
  }

  confirm(): void {
    const token = this.getTokenValue();
    if (!token) {
      this.errorMessage = 'Collez le lien complet ou le code de confirmation.';
      return;
    }

    this.loading = true;
    this.errorMessage = '';
    this.authService.confirmSuperAdminLogin(token)
      .pipe(finalize(() => this.loading = false))
      .subscribe({
        next: () => this.router.navigateByUrl('/admin'),
        error: (error) => this.errorMessage = error.error?.detail ?? 'Le lien de confirmation est invalide ou expiré.',
      });
  }

  private getTokenValue(): string {
    const value = this.token.trim();
    try {
      return new URL(value, window.location.origin).searchParams.get('token') ?? value;
    } catch {
      return value;
    }
  }
}
