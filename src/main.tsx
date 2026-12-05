import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { registerWebMCPTools } from './lib/webmcp';

// Register WebMCP tools for in-browser AI agents on page load
registerWebMCPTools();
if (typeof window !== 'undefined') {
  window.addEventListener('load', registerWebMCPTools);
}

// Register Service Worker for Android PWA offline support & native installation
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then(
      (registration) => {
        console.log('ExpenseTracker ServiceWorker registered successfully: ', registration.scope);
      },
      (err) => {
        console.warn('ExpenseTracker ServiceWorker registration failed: ', err);
      }
    );
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
