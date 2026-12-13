'use strict';

const { contextBridge, ipcRenderer } = require('electron');

/**
 * Secure bridge between the renderer process (React) and the
 * Electron main process. Exposed as window.electronAPI.
 */
contextBridge.exposeInMainWorld('electronAPI', {
  // Send a one-way message to main
  send: (channel, data) => {
    const allowedChannels = ['ws:get-status'];
    if (allowedChannels.includes(channel)) {
      ipcRenderer.send(channel, data);
    }
  },

  // Invoke a main handler and await the response
  invoke: (channel, data) => {
    const allowedChannels = [
      'ipc:dispatch-reading',
      'ipc:get-com-ports',
      'ipc:get-connected-devices',
      'ipc:test-connection',
      'ipc:sync-active-profiles',
      'ws:restart',
      'app:set-startup',
      'ipc:capture-start',
      'ipc:capture-stop',
      'ipc:extract-sample',
      'ipc:set-auto-dispatch',
    ];
    if (allowedChannels.includes(channel)) {
      return ipcRenderer.invoke(channel, data);
    }
    return Promise.reject(new Error(`Channel "${channel}" is not allowed`));
  },

  // Listen for events from the main process
  on: (channel, callback) => {
    const allowedChannels = [
      'ws:status',
      'ws:client-connected',
      'ws:client-disconnected',
      'hardware:data',
      'hardware:status',
      'reading:dispatched',
    ];
    if (allowedChannels.includes(channel)) {
      ipcRenderer.on(channel, callback);
      return () => ipcRenderer.removeListener(channel, callback);
    }
  },

  // Remove all listeners for a channel
  removeAllListeners: (channel) => {
    ipcRenderer.removeAllListeners(channel);
  },
});
