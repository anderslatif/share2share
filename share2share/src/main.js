import './style.css';

import { UploadFileExplorer } from './fileExplorer.js';
import { createAnswer } from './webRTCConnection.js';
import { showDragAndDropWithFileExplorerScreen, showDownloadConnectingScreen, connectionFailedScreen } from './screens.js';


document.addEventListener('DOMContentLoaded', () => {
  // This is the peer the uploads files and wants to share
  if (window.location.pathname === '/') {
    showDragAndDropWithFileExplorerScreen();
    globalThis.fileExplorer = new UploadFileExplorer();
  }

  // This is the other peer that is being shared with
  if (window.location.pathname.startsWith('/share/')) {
    showDownloadConnectingScreen();
    createAnswer().catch((error) => {
      console.error("Could not connect to the sender:", error);
      connectionFailedScreen();
    });
  }
});