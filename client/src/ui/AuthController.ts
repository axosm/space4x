import { api, type AuthResponse } from '../net/api';

export class AuthController {
  private onSuccess: ((res: AuthResponse) => void) | null = null;

  constructor() {
    // Tab switching
    document.getElementById('tab-login')!.addEventListener('click', () => this.switchTab('login'));
    document.getElementById('tab-register')!.addEventListener('click', () => this.switchTab('register'));

    document.getElementById('btn-login')!.addEventListener('click', () => this.doLogin());
    document.getElementById('btn-register')!.addEventListener('click', () => this.doRegister());

    // Enter key support
    document.querySelectorAll('#login-form input, #register-form input').forEach(el => {
      el.addEventListener('keydown', (e: Event) => {
        if ((e as KeyboardEvent).key === 'Enter') {
          const isLogin = !(document.getElementById('login-form') as HTMLElement).style.display.includes('none');
          isLogin ? this.doLogin() : this.doRegister();
        }
      });
    });
  }

  setSuccessHandler(fn: (res: AuthResponse) => void) { this.onSuccess = fn; }

  show() {
    (document.getElementById('auth-screen') as HTMLElement).style.display = 'flex';
  }

  hide() {
    (document.getElementById('auth-screen') as HTMLElement).style.display = 'none';
  }

  private switchTab(tab: 'login' | 'register') {
    const isLogin = tab === 'login';
    (document.getElementById('tab-login') as HTMLElement).classList.toggle('active', isLogin);
    (document.getElementById('tab-register') as HTMLElement).classList.toggle('active', !isLogin);
    (document.getElementById('login-form') as HTMLElement).style.display = isLogin ? 'block' : 'none';
    (document.getElementById('register-form') as HTMLElement).style.display = isLogin ? 'none' : 'block';
    this.clearError();
  }

  private async doLogin() {
    const email = (document.getElementById('login-email') as HTMLInputElement).value.trim();
    const pass  = (document.getElementById('login-pass')  as HTMLInputElement).value;
    try {
      const res = await api.login(email, pass);
      api.setToken(res.token);
      this.onSuccess?.(res);
    } catch (err: unknown) {
      this.showError(err instanceof Error ? err.message : 'Login failed');
    }
  }

  private async doRegister() {
    const name  = (document.getElementById('reg-name')  as HTMLInputElement).value.trim();
    const email = (document.getElementById('reg-email') as HTMLInputElement).value.trim();
    const pass  = (document.getElementById('reg-pass')  as HTMLInputElement).value;
    try {
      const res = await api.register(name, email, pass);
      api.setToken(res.token);
      this.onSuccess?.(res);
    } catch (err: unknown) {
      this.showError(err instanceof Error ? err.message : 'Registration failed');
    }
  }

  private showError(msg: string) {
    const el = document.getElementById('auth-error')!;
    el.textContent = msg;
    el.style.display = 'block';
  }

  private clearError() {
    const el = document.getElementById('auth-error')!;
    el.style.display = 'none';
  }
}
