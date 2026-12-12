import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  ApplicationConfig,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideRouter } from '@angular/router';

import { routes } from './app.routes';
import { RuntimeConfigService } from './core/config/runtime-config.service';
import { accessTokenInterceptor } from './core/auth/interceptors/access-token.interceptor';
import { tokenRefreshInterceptor } from './core/auth/interceptors/token-refresh.interceptor';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideHttpClient(withInterceptors([tokenRefreshInterceptor, accessTokenInterceptor])),
    provideAppInitializer(() => inject(RuntimeConfigService).load()),
    provideRouter(routes),
  ],
};
