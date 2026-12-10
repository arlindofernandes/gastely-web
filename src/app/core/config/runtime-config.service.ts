import { HttpBackend, HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom, map, timeout } from 'rxjs';

import { RuntimeConfig, validateRuntimeConfig } from './runtime-config';

@Injectable({ providedIn: 'root' })
export class RuntimeConfigService {
  private readonly http = new HttpClient(inject(HttpBackend));
  private config: RuntimeConfig | undefined;
  private initialization: Promise<void> | undefined;

  get value(): RuntimeConfig {
    if (this.config === undefined) {
      throw new Error('Runtime configuration has not been initialized');
    }
    return this.config;
  }

  load(): Promise<void> {
    return (this.initialization ??= firstValueFrom(
      this.http
        .get<unknown>('config.json', { headers: { 'Cache-Control': 'no-cache' } })
        .pipe(timeout(5000), map(validateRuntimeConfig)),
    ).then((config) => {
      this.config = config;
    }));
  }
}
