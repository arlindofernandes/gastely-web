import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';

bootstrapApplication(App, appConfig).catch(() => {
  const errorMessage = document.getElementById('bootstrap-error');
  if (errorMessage) {
    errorMessage.hidden = false;
    errorMessage.focus();
  }
});
