import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { ActivatedRoute, Router } from '@angular/router';
import { finalize } from 'rxjs';

import { AuthService } from '../../../../core/auth/services/auth.service';
import { loginErrorMessage } from './login-error';
import { safeReturnUrl } from './return-url';

@Component({
  selector: 'app-login',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
  ],
  templateUrl: './login.html',
  styleUrl: './login.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Login {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);
  private readonly formBuilder = inject(FormBuilder).nonNullable;

  readonly isLoggingIn = this.auth.isLoggingIn;
  readonly busy = signal(false);
  readonly errorMessage = signal('');
  readonly showPassword = signal(false);
  readonly form = this.formBuilder.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.pattern(/\S/)]],
  });

  submit(): void {
    if (this.busy() || this.auth.isLoggingIn()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const credentials = this.form.getRawValue();
    this.errorMessage.set('');
    this.busy.set(true);
    this.form.disable();
    let navigating = false;
    this.auth
      .login(credentials)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          if (!navigating) {
            this.form.enable();
            this.busy.set(false);
          }
        }),
      )
      .subscribe({
        next: () => {
          navigating = true;
          const destination = safeReturnUrl(
            this.router,
            this.route.snapshot.queryParamMap.get('returnUrl'),
          );
          void this.router.navigateByUrl(destination, { replaceUrl: true }).then(
            (success) => {
              if (!success && !this.destroyRef.destroyed) {
                this.errorMessage.set('Não foi possível entrar. Tente novamente mais tarde.');
                this.form.enable();
                this.busy.set(false);
              }
            },
            () => {
              if (!this.destroyRef.destroyed) {
                this.errorMessage.set('Não foi possível entrar. Tente novamente mais tarde.');
                this.form.enable();
                this.busy.set(false);
              }
            },
          );
        },
        error: (error: unknown) => this.errorMessage.set(loginErrorMessage(error)),
      });
  }
}
