import { ChangeDetectionStrategy, Component } from '@angular/core';

@Component({
  selector: 'app-home',
  template: `
    <main class="home">
      <p class="home__brand">Gastely</p>
      <h1>Bem-vindo ao Gastely</h1>
      <p>Você está na sua área autenticada.</p>
    </main>
  `,
  styles: `
    .home {
      max-width: 60rem;
      margin: 0 auto;
      padding: var(--gds-space-8) var(--gds-space-6);
      color: var(--gds-color-text-primary);
    }
    .home__brand {
      color: var(--gds-brand-primary-dark);
      font-size: var(--gds-font-size-xl);
      font-weight: 700;
      margin-bottom: var(--gds-space-12);
    }
    h1 {
      font-size: var(--gds-font-size-3xl);
      line-height: var(--gds-line-height-tight);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Home {}
