import { renderFileExplorerItems, animateItemEnter, animateItemExit } from './screens.js';
import { findItemByPath } from './util.js';

export class BaseFileExplorer {
	constructor(items = []) {
		this.items = items;
	}

	toggleFolder(path) {
		const item = findItemByPath(this.items, path);
		if (item && item.type === 'folder') {
			item.isOpen = !item.isOpen;
			this.updateView();
		}
	}

	updateView(isDownloadMode = false) {
		const itemsList = document.querySelector('#file-explorer .items-list');
		if (!itemsList) return;

		renderFileExplorerItems(this.items, 0, null, isDownloadMode);
	}
}

export class UploadFileExplorer extends BaseFileExplorer {
  constructor() {
    super([]);
    this.setupEventListeners();
    this.setupClickToBrowse();
    this.updateView();
  }

  setupClickToBrowse() {
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.multiple = true;
    fileInput.style.display = "none";

    fileInput.addEventListener("change", (event) => {
      const files = Array.from(event.target.files);
      // Otherwise choosing the same file again would not trigger a change event
      fileInput.value = "";
      this.addDroppedFiles(files);
      this.updateDropZone();
    });

    document.body.appendChild(fileInput);

    document.getElementById("global-drop-zone")?.addEventListener("click", () => {
      fileInput.click();
    });
  }

  // The drop zone covers the whole page as long as there are no files
  updateDropZone() {
    const isEmpty = this.items.length === 0;
    // The drop zone is gone if sharing was started while an item was being deleted
    document.getElementById("global-drop-zone")?.classList.toggle("initial", isEmpty);
  }

  setupEventListeners() {
    const globalDropZone = document.getElementById('global-drop-zone');
    let dragCounter = 0;

    // Show drop zone when dragging files anywhere
    document.addEventListener('dragenter', (event) => {
      if (event.dataTransfer && (event.dataTransfer.types.includes('Files') || event.dataTransfer.types.includes('application/x-moz-file'))) {
        dragCounter++;
        globalDropZone.classList.add('active');
      }
    });
    document.addEventListener('dragover', (event) => {
      if (event.dataTransfer && (event.dataTransfer.types.includes('Files') || event.dataTransfer.types.includes('application/x-moz-file'))) {
        event.preventDefault();
        globalDropZone.classList.add('active');
      }
    });
    document.addEventListener('dragleave', (event) => {
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) {
        globalDropZone.classList.remove('active');
      }
    });
    document.addEventListener('drop', async (event) => {
      globalDropZone.classList.remove('active');
      dragCounter = 0;
      if (event.dataTransfer && (event.dataTransfer.files.length > 0)) {
        event.preventDefault();
        const entries = Array.from(event.dataTransfer.items)
          .map(item => item.webkitGetAsEntry?.())
          .filter(entry => entry != null);

        if (entries.length > 0) {
          for (const entry of entries) {
            try {
              await this.traverseFileTree(entry, '');
            } catch (error) {
              console.error("Could not read:", entry.name, error);
            }
          }
        } else {
          this.addDroppedFiles(Array.from(event.dataTransfer.files));
        }

        this.updateDropZone();
      }
    });
  }

  // Recursively traverse dropped folders (webkitGetAsEntry API)
  async traverseFileTree(item, path) {
    if (item.isFile) {
      const file = await new Promise((resolve, reject) => item.file(resolve, reject));
      this.addFileByPath(path + file.name, file);
    } else if (item.isDirectory) {
      const directoryReader = item.createReader();
      const readBatch = () => new Promise((resolve, reject) => directoryReader.readEntries(resolve, reject));

      // Chrome returns at most 100 entries at a time, an empty batch means that all are read
      let entries = await readBatch();
      while (entries.length > 0) {
        for (const entry of entries) {
          await this.traverseFileTree(entry, path + item.name + '/');
        }
        entries = await readBatch();
      }
    }
  }

  // Add dropped files as flat items with relativePath and blob
  addDroppedFiles(files) {
    files.forEach(file => {
      const item = {
        name: file.name,
        type: 'file',
        size: file.size,
        lastModified: file.lastModified,
        relativePath: file.webkitRelativePath || file.name,
        blob: file
      };
      this.addItem(item);
    });
  }

  // Add a file to the nested structure by its path
  addFileByPath(path, file) {
    const parts = path.split('/').filter(Boolean);
    let current = this.items;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const isFile = i === parts.length - 1;
      let existing = current.find(item => item.name === part);
      if (!existing) {
        if (isFile) {
          const fileItem = {
            name: part,
            type: 'file',
            size: file.size,
            lastModified: file.lastModified,
            blob: file
          };
          this.addItem(fileItem, current);
          return;
        } else {
          existing = {
            name: part,
            type: 'folder',
            items: []
          };
          current.push(existing);
        }
      }
      if (!isFile) {
        current = existing.items;
      }
    }
  }

  addItem(item, parentItems = this.items) {
    if (parentItems.some(existing => existing.name === item.name)) return;
    parentItems.push(item);
    this.updateView();
    animateItemEnter(item.name);
  }

  deleteItem(path) {
    const item = findItemByPath(this.items, path);
    if (!item) return;
    const parentPath = path.split('/').slice(0, -1).join('/');
    const siblings = parentPath ? findItemByPath(this.items, parentPath).items : this.items;

    animateItemExit(path, () => {
      // Look up the position now, other items may have been deleted during the animation
      const index = siblings.indexOf(item);
      if (index !== -1) siblings.splice(index, 1);
      this.updateView();
      this.updateDropZone();
    });
  }
}

export class DownloadFileExplorer extends BaseFileExplorer {
	constructor(items) {
		super(items);
    const isDownloadMode = true;
		this.updateView(isDownloadMode);
	}

	deleteItem() {
		// No-op in download mode
	}
}