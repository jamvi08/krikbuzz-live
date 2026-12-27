/** Who is signed in on this phone, and every request that needs to prove it. */

export interface User {
  id: string;
  email: string;
  name: string;
  /** `fan`, `owner` of a team, `moderator` or `admin`. A newer server may know more, and those count as fans. */
  role: string;
  /** They have shown that the email is theirs. */
  confirmed?: boolean;
}

export interface Account {
  user: User | null;
  /** True when the server stopped accepting the token, rather than the fan signing out. */
  expired: boolean;
}

/** One value that this phone keeps. */
export interface Slot {
  read: () => string | null;
  write: (value: string | null) => void;
}

export interface SessionOptions {
  api: string;
  /** Kept encrypted. Opening it takes time, so it is only read for the first request. */
  token: Slot;
  /** Who it belongs to: to show at once. */
  user: Slot;
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
}

export class ApiError extends Error {
  /** The HTTP status, or 0 when there was no answer at all. */
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

type SignedIn = { token: string; user: User };

const TIMEOUT_MS = 15_000;

function parse(text: string | null): User | null {
  try {
    return JSON.parse(text ?? 'null') as User | null;
  } catch {
    return null; // damaged: simply not signed in
  }
}

export class Session {
  private account: Account;
  /** Undefined until it has been read. */
  private token: string | null | undefined;
  private listeners = new Set<() => void>();

  constructor(private opts: SessionOptions) {
    this.account = { user: parse(opts.user.read()), expired: false };
    if (!this.account.user) this.token = null;
  }

  getAccount = () => this.account;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** Calls the API with the fan's token. Failures are ApiErrors with a message fit to show. */
  request = async <T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> => {
    const token = this.key();
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const late = new AbortController();
    const timer = setTimeout(() => late.abort(), TIMEOUT_MS);
    let res: Response;
    let data: (T & { error?: string }) | null;
    try {
      res = await (this.opts.fetch ?? fetch)(this.opts.api + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: late.signal });
      data = (await res.json().catch(() => null)) as typeof data;
    } catch {
      throw new ApiError(0, 'No answer from the server. Check your connection and try again.');
    } finally {
      clearTimeout(timer);
    }
    if (res.ok && data) return data;
    if (res.status === 401 && token && token === this.token) this.save(null, true);
    throw new ApiError(res.status, data?.error ?? 'Something went wrong. Try again.');
  };

  async signIn(email: string, password: string): Promise<User> {
    return this.save(await this.request<SignedIn>('POST', '/api/auth/login', { email, password }));
  }

  /** `codeSent`: we have emailed them a code to confirm the address. */
  async signUp(name: string, email: string, password: string): Promise<{ user: User; codeSent: boolean }> {
    const { codeSent = false, ...next } = await this.request<SignedIn & { codeSent?: boolean }>('POST', '/api/auth/signup', { name, email, password });
    return { user: this.save(next), codeSent };
  }

  sendCode = () => this.request('POST', '/api/auth/confirm/send');

  async confirmEmail(code: string) {
    const { user } = await this.request<{ user: User }>('POST', '/api/auth/confirm', { code });
    if (this.token) this.save({ token: this.token, user });
  }

  /** The server never says whether there is such an account. */
  forgotPassword = (email: string) => this.request('POST', '/api/auth/forgot', { email });

  async resetPassword(email: string, code: string, password: string): Promise<User> {
    return this.save(await this.request<SignedIn>('POST', '/api/auth/reset', { email, code, password }));
  }

  signOut = () => void this.save(null);

  /** Asks the server whether the token still works, and for the latest name and role. */
  check = async () => {
    const token = this.key();
    if (!token) return;
    try {
      const { user } = await this.request<{ user: User }>('GET', '/api/auth/me');
      if (this.token === token) this.save({ token, user });
    } catch {
      // A refused token has already signed them out; anything else can wait.
    }
  };

  private key(): string | null {
    if (this.token === undefined) {
      this.token = this.opts.token.read();
      // The encrypted part is gone, for example after a restore on another phone.
      if (!this.token) this.save(null, true);
    }
    return this.token;
  }

  private save(next: SignedIn): User;
  private save(next: null, expired?: boolean): null;
  private save(next: SignedIn | null, expired = false): User | null {
    if (next?.token !== this.token) this.opts.token.write(next?.token ?? null);
    this.token = next?.token ?? null;
    const user = next?.user ?? null;
    const text = user && JSON.stringify(user);
    const same = text === JSON.stringify(this.account.user) && expired === this.account.expired;
    if (same) return user;
    this.opts.user.write(text);
    this.account = { user, expired };
    for (const listener of this.listeners) listener();
    return user;
  }
}

/** What is wrong with a form before it is sent, and in which field. */
export interface Wrong {
  text: string;
  field?: string;
}

export const isCode = (code: string) => /^\d{6}$/.test(code.replace(/\s/g, ''));
export const isEmail = (email: string) => /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*$/.test(email.trim());

export const NO_CODE: Wrong = { text: 'Enter the six digits from the email.', field: 'code' };
export const SHORT: Wrong = { text: 'Use at least 6 characters for the password.', field: 'password' };

export function complaint(form: { name?: string; email: string; password: string }): Wrong | null {
  for (const field of ['name', 'email', 'password'] as const) {
    if (form[field] !== undefined && !form[field].trim()) return { text: `Enter your ${field}.`, field };
    if (field === 'email' && !isEmail(form.email)) return { text: 'Enter a valid email address.', field };
  }
  return form.name !== undefined && form.password.length < 6 ? SHORT : null;
}
