import axios from 'axios';

// Global Axios Configuration
axios.defaults.withCredentials = true;
let baseURL = import.meta.env.VITE_API_URL || 'http://localhost:5001/api';

// In production (Electron build), use the same origin as the frontend
if (import.meta.env.PROD && !import.meta.env.VITE_API_URL) {
  baseURL = `${window.location.origin}/api`;
}

// Auto-append /api if it's missing from the production environment variable
if (baseURL && !baseURL.endsWith('/api')) {
  baseURL = baseURL.endsWith('/') ? `${baseURL}api` : `${baseURL}/api`;
}

axios.defaults.baseURL = baseURL;


// Request Interceptor: Inject Token
axios.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response Interceptor: Handle 401s
axios.interceptors.response.use(
  (response) => {
    const path = response.config.url?.split('?')[0] || '';
    const method = response.config.method;
    if (response.data?.success !== false && (
      (method === 'put' && /\/notifications\/(?:mark-read|[^/]+\/read)\/?$/.test(path)) ||
      (method === 'post' && /\/orders\/[^/]+\/finish-secondary\/?$/.test(path)) ||
      (method === 'delete' && /\/notifications\/[^/]+\/?$/.test(path))
    )) {
      window.dispatchEvent(new Event('notifications-updated'));
    }
    if (response.data?.success !== false && ['post', 'put', 'patch', 'delete'].includes(method || '') &&
      (/^\/(?:failed-cores|failed-transformers|return-forms)(?:\/|$)/.test(path) || /\/transformers\/[^/]+\/approve-stage$/.test(path) || /\/strict-approvals\/[^/]+\/resolve$/.test(path))) {
      window.dispatchEvent(new Event('failures-updated'));
    }
    return response;
  },
  (error) => {
    if (error.response?.status === 401) {
      const isAuthPath = error.config.url?.includes('/auth/login');

      if (!isAuthPath) {
        console.warn("Unauthorized request detected. Clearing session and redirecting to login.");
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        window.dispatchEvent(new Event('session-expired'));
      }
    }
    return Promise.reject(error);
  }
);

export default axios;
