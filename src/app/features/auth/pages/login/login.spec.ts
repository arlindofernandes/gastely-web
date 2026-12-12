import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { Subject, TimeoutError, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from '../../../../core/auth/services/auth.service';
import { Login } from './login';

describe('Login', () => {
  let fixture: ComponentFixture<Login>;
  let page: HTMLElement;
  const auth = { login: vi.fn(), refresh: vi.fn(), logout: vi.fn(), isLoggingIn: signal(false) };
  let router: Router;

  function setValue(selector: string, value: string): void {
    const input = page.querySelector<HTMLInputElement>(selector)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
  }

  function submit(): void {
    page
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    fixture.detectChanges();
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    await TestBed.configureTestingModule({
      imports: [Login],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: AuthService, useValue: auth },
      ],
    }).compileComponents();
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    fixture = TestBed.createComponent(Login);
    page = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
  });

  afterEach(() => {
    expect(auth.refresh).not.toHaveBeenCalled();
    expect(auth.logout).not.toHaveBeenCalled();
    TestBed.inject(HttpTestingController).verify();
  });

  it('renders the form and labelled fields', () => {
    expect(page.querySelector('form')).not.toBeNull();
    expect(page.querySelector('input[autocomplete="username"]')).not.toBeNull();
    expect(page.querySelector('input[autocomplete="current-password"]')).not.toBeNull();
    expect(page.textContent).toContain('E-mail');
    expect(page.textContent).toContain('Senha');
    expect(page.textContent).toContain('Entrar');
  });

  it('shows required messages after submitting empty fields', () => {
    submit();
    expect(page.textContent).toContain('Informe seu e-mail.');
    expect(page.textContent).toContain('Informe sua senha.');
    expect(auth.login).not.toHaveBeenCalled();
  });

  it('rejects invalid email and accepts a valid address', () => {
    setValue('input[formControlName="email"]', 'invalid');
    expect(page.textContent).toContain('Informe um e-mail válido.');
    setValue('input[formControlName="email"]', 'person@example.com');
    expect(fixture.componentInstance.form.controls.email.valid).toBe(true);
  });

  it('rejects whitespace-only passwords without imposing a minimum length', () => {
    setValue('input[formControlName="password"]', '   ');
    expect(page.textContent).toContain('Informe sua senha.');
    setValue('input[formControlName="password"]', 'a');
    expect(fixture.componentInstance.form.controls.password.valid).toBe(true);
  });

  it('toggles password visibility while preserving its exact value', () => {
    const password = page.querySelector<HTMLInputElement>('input[formControlName="password"]')!;
    setValue('input[formControlName="password"]', ' a ');
    const toggle = page.querySelector<HTMLButtonElement>('button[aria-label="Mostrar senha"]')!;
    expect(toggle.type).toBe('button');
    toggle.click();
    fixture.detectChanges();
    expect(password.type).toBe('text');
    expect(password.value).toBe(' a ');
    expect(toggle.getAttribute('aria-label')).toBe('Ocultar senha');
    toggle.click();
    fixture.detectChanges();
    expect(password.type).toBe('password');
    expect(password.value).toBe(' a ');
  });

  it('submits unchanged credentials once and shows the pending state', () => {
    const result = new Subject<void>();
    auth.login.mockReturnValue(result);
    setValue('input[formControlName="email"]', 'person@example.com');
    setValue('input[formControlName="password"]', ' a ');
    submit();
    submit();
    expect(auth.login).toHaveBeenCalledOnce();
    expect(auth.login).toHaveBeenCalledWith({ email: 'person@example.com', password: ' a ' });
    expect(page.textContent).toContain('Entrando...');
    expect(page.querySelector<HTMLInputElement>('input')!.disabled).toBe(true);
    result.next();
    result.complete();
    expect(router.navigateByUrl).toHaveBeenCalledWith(expect.anything(), { replaceUrl: true });
  });

  it.each([
    [
      new HttpErrorResponse({ status: 401, error: { code: 'invalid-credentials' } }),
      'E-mail ou senha incorretos.',
    ],
    [
      new HttpErrorResponse({ status: 401, error: { code: 'invalid-token' } }),
      'Não foi possível entrar. Tente novamente mais tarde.',
    ],
    [new HttpErrorResponse({ status: 400 }), 'Verifique os dados informados.'],
    [
      new HttpErrorResponse({ status: 429 }),
      'Muitas tentativas. Aguarde um momento antes de tentar novamente.',
    ],
    [
      new HttpErrorResponse({ status: 503 }),
      'Serviço temporariamente indisponível. Tente novamente mais tarde.',
    ],
    [new HttpErrorResponse({ status: 0 }), 'Não foi possível conectar ao serviço.'],
    [new TimeoutError(), 'O serviço demorou para responder. Tente novamente.'],
    [new Error('internal'), 'Não foi possível entrar. Tente novamente mais tarde.'],
  ])('shows a safe message for an authentication failure', (failure, message) => {
    auth.login.mockReturnValue(throwError(() => failure));
    setValue('input[formControlName="email"]', 'person@example.com');
    setValue('input[formControlName="password"]', 'a');
    submit();
    expect(page.querySelector('[role="alert"]')?.textContent).toContain(message);
    expect(router.navigateByUrl).not.toHaveBeenCalled();
    expect(page.querySelector<HTMLInputElement>('input')!.disabled).toBe(false);
  });

  it('clears the previous error and permits a new attempt', () => {
    const pending = new Subject<void>();
    auth.login
      .mockReturnValueOnce(throwError(() => new Error('failure')))
      .mockReturnValueOnce(pending);
    setValue('input[formControlName="email"]', 'person@example.com');
    setValue('input[formControlName="password"]', 'a');
    submit();
    expect(page.querySelector('[role="alert"]')).not.toBeNull();
    submit();
    expect(page.querySelector('[role="alert"]')).toBeNull();
    expect(auth.login).toHaveBeenCalledTimes(2);
  });

  it.each([false, 'reject'])(
    'releases the form if navigation does not complete: %s',
    async (outcome) => {
      const pending = new Subject<void>();
      auth.login.mockReturnValue(pending);
      if (outcome === false) vi.mocked(router.navigateByUrl).mockResolvedValueOnce(false);
      else vi.mocked(router.navigateByUrl).mockRejectedValueOnce(new Error('navigation failed'));
      setValue('input[formControlName="email"]', 'person@example.com');
      setValue('input[formControlName="password"]', 'a');
      submit();
      pending.next();
      pending.complete();
      await Promise.resolve();
      fixture.detectChanges();
      expect(page.querySelector('[role="alert"]')?.textContent).toContain(
        'Não foi possível entrar.',
      );
      expect(page.querySelector<HTMLInputElement>('input')!.disabled).toBe(false);
    },
  );

  it('cancels observation when the component is destroyed', () => {
    const pending = new Subject<void>();
    auth.login.mockReturnValue(pending);
    setValue('input[formControlName="email"]', 'person@example.com');
    setValue('input[formControlName="password"]', 'a');
    submit();
    fixture.destroy();
    pending.next();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
    expect(pending.observed).toBe(false);
  });
});
