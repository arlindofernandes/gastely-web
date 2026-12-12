import { HttpErrorResponse } from '@angular/common/http';
import { TimeoutError } from 'rxjs';

export function loginErrorMessage(error: unknown): string {
  if (error instanceof TimeoutError) return 'O serviço demorou para responder. Tente novamente.';
  if (error instanceof HttpErrorResponse) {
    const body: unknown = error.error;
    const code =
      body !== null && typeof body === 'object' && 'code' in body ? body.code : undefined;
    if (error.status === 401 && code === 'invalid-credentials')
      return 'E-mail ou senha incorretos.';
    if (error.status === 400) return 'Verifique os dados informados.';
    if (error.status === 429)
      return 'Muitas tentativas. Aguarde um momento antes de tentar novamente.';
    if (error.status === 503)
      return 'Serviço temporariamente indisponível. Tente novamente mais tarde.';
    if (error.status === 0) return 'Não foi possível conectar ao serviço.';
  }
  return 'Não foi possível entrar. Tente novamente mais tarde.';
}
