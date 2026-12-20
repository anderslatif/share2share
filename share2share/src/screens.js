import { answerCandidateRequestsAllFiles, answerCandidateRequestsAFile } from "./webRTCHandlers.js";
import { createShareLink } from "./util.js";
import { DownloadFileExplorer } from "./fileExplorer.js";

// #######################################################
// Drag and Drop + File Explorer Screens
// #######################################################

let explorerClickHandler = null;

// File names come from the other peer, so they must never be inserted as raw HTML
function escapeHTML(text) {
	const replacements = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
	return String(text).replace(/[&<>"']/g, (character) => replacements[character]);
}

function generateExplorerHTML(items, level, parentPath, isDownloadMode) {
	return items.map((item, index) => {
		const currentPath = parentPath ? `${parentPath}/${item.name}` : item.name;
		const safeName = escapeHTML(item.name);
		const safePath = escapeHTML(currentPath);
		const isFolder = item.type === 'folder';
		if (item.isOpen === undefined) item.isOpen = true;
		let isOpen = item.isOpen;
		const indent = level * 20;
		return `
			<div class="item ${isFolder ? 'is-folder' : 'is-file'} ${isDownloadMode ? 'downloadable' : ''} ${index % 2 === 0 ? 'even' : 'odd'}"
				 style="margin-left: ${indent}px"
				 data-name="${safeName}"
				 data-path="${safePath}">
				<span class="icon" style="cursor: pointer;">
					${isFolder ? (isOpen ? '📂' : '📁') :  '📄'}
				</span>
				<span class="name">${safeName}</span>
				<button class="${isDownloadMode ? 'download-btn' : 'delete-btn'}"
					data-path="${safePath}"
					title="${isDownloadMode ? 'Download this item only' : 'Delete this item'}">
					${isDownloadMode ? '📥' : '🗑️'}
				</button>
			</div>
			${isFolder && isOpen ? `
				<div class="folder-content">
					${generateExplorerHTML(item.items || [], level + 1, currentPath, isDownloadMode)}
				</div>
			` : ''}
		`;
	}).join('');
}

// Prevents an accidental double-click from requesting the same download twice
function disableBriefly(button) {
	button.disabled = true;
	setTimeout(() => { button.disabled = false; }, 1000);
}

export function showDragAndDropWithFileExplorerScreen() {
    document.getElementById("screen-wrapper").innerHTML = `
    	<div id="global-drop-zone" class="drop-zone initial">
    		<h3>drop files or folders to share</h3>
    		<span class="icon">+</span>
    	</div>
    	<div id="file-explorer">
    		<div class="items-list"></div>
    		<button id="start-sharing-button">Start Sharing</button>
    	</div>
    `;

    document.getElementById('start-sharing-button').addEventListener('click', createShareLink);
}



export function renderFileExplorerItems(items, level = 0, parentPath = '', isDownloadMode) {
	if (!Array.isArray(items)) return '';

	const html = generateExplorerHTML(items, level, parentPath, isDownloadMode);
	const container = document.querySelector('#file-explorer .items-list');
	if (container) {
		container.innerHTML = html;

		if (!explorerClickHandler) {
			explorerClickHandler = (e) => {
				const itemEl = e.target.closest('.item');
				if (!itemEl) return;
				const path = itemEl.dataset.path;

				if (e.target.closest('.icon')) {
					window.fileExplorer?.toggleFolder?.(path);
					renderFileExplorerItems(window.fileExplorer.items, 0, '', isDownloadMode);
				} else if (e.target.classList.contains('delete-btn')) {
					window.fileExplorer?.deleteItem?.(path);
				} else if (e.target.classList.contains('download-btn')) {
					e.stopPropagation();
					console.log("Download button clicked. Path:", path);
					if (path) {
						disableBriefly(e.target);
						answerCandidateRequestsAFile(path);
					}
				}
			};
			container.addEventListener('click', explorerClickHandler);
		}
	}

	return html;
}

export function animateItemEnter(name) {
	const item = document.querySelector(`[data-name="${CSS.escape(name)}"]`);
	if (item) {
		item.classList.add('item-enter');
		setTimeout(() => item.classList.remove('item-enter'), 300);
	}
}

export function animateItemExit(path, callback) {
	const item = document.querySelector(`.item[data-path="${CSS.escape(path)}"]`);
	if (!item) return callback();
	item.classList.add('item-exit');
	setTimeout(() => {
		callback();
	}, 300);
}

// #######################################################
// Ready to Share Screens
// #######################################################

export function showShareLinkScreen(shareId) {
	document.getElementById("screen-wrapper").innerHTML = `
		<div id="ready-to-transfer">
			<h1 class="transfer-title">You're ready to share!</h1>
			<h3>Send this link to the person you want to share with.</h3>
			<div class="transfer-link-container">
				<input type="text" id="transfer-link" readonly value="${window.location.origin}/share/${shareId}" />
				<button id="copy-link-button" title="Copy to clipboard">📋</button>
				<span id="copy-feedback" class="copy-feedback">Copied!</span>
			</div>
			<p>Keep this tab open until the files have been sent. The link works for one person.</p>
		</div>
		<h2>Files:</h2>
		<div id="files-transferred"></div>
	`;

	const input = document.getElementById("transfer-link");
	const feedback = document.getElementById("copy-feedback");
	const copyButton = document.getElementById("copy-link-button");

	navigator.clipboard.writeText(input.value).then(() => {
		feedback.classList.add("show");
		setTimeout(() => feedback.classList.remove("show"), 1500);
	}).catch((error) => {
		console.error("Auto-copy failed:", error);
	});

	if (copyButton && input && feedback) {
		copyButton.addEventListener("click", () => {
			navigator.clipboard.writeText(input.value).then(() => {
				feedback.classList.add("show");
				setTimeout(() => feedback.classList.remove("show"), 1500);
			}).catch((error) => {
				console.error("Auto-copy failed:", error);
			});
		});
	}

}

// Adds a file to the list and returns a function that updates its status
export function addFilesTransferredItem(fileName) {
	const transferredItem = document.createElement("p");
	document.getElementById("files-transferred").appendChild(transferredItem);

	return (status) => {
		transferredItem.textContent = `${fileName}: ${status}`;
	};
}

export function sharingConnectionFailedScreen() {
	document.getElementById("screen-wrapper").innerHTML = `
		<div id="sharing-connection-failed">
			<h1 class="connection-failed-header">Connection to Peer Failed</h1>
			<p>Could not connect to the other person. Some networks block direct connections, so trying another network may help.</p>
			<p>Please try to share the files from scratch and create a new connection.</p>
			<button id="retry-button">Retry</button>
		</div>
	`;
	document.getElementById("retry-button")?.addEventListener("click", () => {
		window.location.href = "/";
	});
}

// #######################################################
// Download Screens
// #######################################################


export function showDownloadConnectingScreen() {
	document.getElementById("screen-wrapper").innerHTML = `
		<div id="ready-to-download">
			<h1 id="answer-candidate-message">Trying to connect...</h1>
			<div class="connecting-spinner"></div>
		</div>
	`;
}

export function showLoadingFileListScreen() {
	document.getElementById("screen-wrapper").innerHTML = `
		<div id="download-file-list">
			<h1>Loading the file list...</h1>
		</div>
	`;
}

export function showDownloadWithFileListScreen(files) {
	document.getElementById("screen-wrapper").innerHTML = `
		<div id="download-file-list">
		<button id="download-all-button">Download All</button>
			<div id="file-explorer">
			<div class="items-list"></div>
			</div>
			<p id="download-status"></p>
		</div>
	`;
	window.fileExplorer = new DownloadFileExplorer(files);
  
	const downloadAllButton = document.getElementById('download-all-button');
	downloadAllButton.addEventListener('click', () => {
		disableBriefly(downloadAllButton);
		answerCandidateRequestsAllFiles();
	});
}

export function showDownloadStatus(message) {
	const downloadStatus = document.getElementById("download-status");
	if (downloadStatus) downloadStatus.textContent = message;
}

export function connectionFailedScreen(message = "Could not connect to the other person. Some networks block direct connections, so trying another network may help.") {
	document.getElementById("screen-wrapper").innerHTML = `
		<div id="connection-failed">
			<h1 class="connection-failed-header">Connection Failed</h1>
			<p>${message}</p>
			<p>Please get the sender to start the process over again and send you a new link.</p>
		</div>
	`;
}	