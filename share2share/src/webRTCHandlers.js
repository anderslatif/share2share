import { getDataChannel } from "./webRTCConnection.js";
import { showDownloadWithFileListScreen, showDownloadStatus, addFilesTransferredItem } from "./screens.js";
import { downloadFileLocally, findItemByPath } from "./util.js";
import { zipFolder } from "./zipUtil.js";
import { file } from "jszip";

// #######################################################
// Messaging
// #######################################################

export function offerCandidateSendsFileList(fileItems) {
    const dataChannel = getDataChannel();

    function sanitizeForTransfer(item) {
        const base = {
            name: item.name,
            type: item.type,
            size: item.size,
            lastModified: item.lastModified
        };
        if (item.type === "folder") {
            base.items = (item.items || []).map(sanitizeForTransfer);
        }
        return base;
    }

    // Sent in parts since browsers limit the size of a single message (256 KB in Chrome)
    const fileList = JSON.stringify(fileItems.map(sanitizeForTransfer));
    const partLength = 16 * 1024;

    for (let offset = 0; offset < fileList.length; offset += partLength) {
        dataChannel.send(JSON.stringify({
            eventName: 'offerFileListPart',
            payload: {
                text: fileList.slice(offset, offset + partLength),
                isLast: offset + partLength >= fileList.length
            }
        }));
    }
}

const maxBufferedAmount = 1024 * 1024;

// Sending faster than the network can deliver fills the data channel's buffer until send() throws
function waitForBufferSpace(dataChannel) {
	if (dataChannel.bufferedAmount <= maxBufferedAmount) return Promise.resolve();
	return waitForBufferToDrain(dataChannel, maxBufferedAmount / 4);
}

// Resolves once at most targetAmount bytes are left in the data channel's buffer
function waitForBufferToDrain(dataChannel, targetAmount) {
	if (dataChannel.bufferedAmount <= targetAmount) return Promise.resolve();

	return new Promise((resolve, reject) => {
		const listeners = new AbortController();
		const options = { signal: listeners.signal };
		dataChannel.bufferedAmountLowThreshold = targetAmount;
		dataChannel.addEventListener("bufferedamountlow", () => {
			listeners.abort();
			resolve();
		}, options);
		dataChannel.addEventListener("close", () => {
			listeners.abort();
			reject(new Error("The connection closed during the transfer."));
		}, options);
	});
}

let transferQueue = Promise.resolve();
let unfinishedTransfers = 0;

// Closing the tab cancels the transfers, so the browser asks the sender to confirm
window.addEventListener("beforeunload", (event) => {
	if (unfinishedTransfers > 0) event.preventDefault();
});

// Files are sent one at a time. Chunks are raw binary without a file name,
// so the receiver assumes that they belong to the latest fileMeta.
function queueFileTransfer(fileItem) {
	const showStatus = addFilesTransferredItem(fileItem.name);
	showStatus("waiting");
	unfinishedTransfers++;

	transferQueue = transferQueue
		.then(() => offerCandidateSendsFile(fileItem, (percent) => showStatus(`${percent}%`)))
		.then(() => showStatus("sent"))
		.catch((error) => {
			showStatus("failed");
			console.error("Could not send the file:", fileItem.name, error);
		})
		.finally(() => unfinishedTransfers--);
}

export async function offerCandidateSendsFile(fileItem, onProgress) {
	const dataChannel = getDataChannel();
	const chunkSize = 16 * 1024;

	if (fileItem.type === "folder") {
		const zippedBlob = await zipFolder(fileItem);
		console.log('Zipped folder blob:', zippedBlob);
		fileItem = {
			blob: zippedBlob,
			name: fileItem.name + ".zip",
			size: zippedBlob.size,
			type: zippedBlob.type
		};
	}

	const { blob, name, size, type } = fileItem;

	// Step 1: Send file metadata
	dataChannel.send(JSON.stringify({
		eventName: "fileMeta",
		payload: { name, size, type }
	}));

	// Step 2: Read and send the file one chunk at a time
	for (let offset = 0; offset < blob.size; offset += chunkSize) {
		await waitForBufferSpace(dataChannel);
		dataChannel.send(await blob.slice(offset, offset + chunkSize).arrayBuffer());
		onProgress(Math.floor(Math.min(offset + chunkSize, blob.size) / blob.size * 100));
	}

	// Step 3: Tell the receiver that the file is complete
	dataChannel.send(JSON.stringify({
		eventName: "fileEnd",
		payload: { name }
	}));

	// The file only counts as sent once nothing is left in the buffer
	await waitForBufferToDrain(dataChannel, 0);
}

export function answerCandidateRequestsAllFiles() {
    const dataChannel = getDataChannel();

    const data = JSON.stringify({
        eventName: 'answerRequestsAllFiles',
    });

    dataChannel.send(data);
    showDownloadStatus("Waiting for the files...");
}

export function answerCandidateRequestsAFile(path) {
    const dataChannel = getDataChannel();

    const data = JSON.stringify({
        eventName: 'answerRequestsAFile',
        payload: { path }
    });

    dataChannel.send(data);
    showDownloadStatus(`Waiting for ${path.split("/").pop()}...`);
}


// #######################################################
// Message Handling
// #######################################################

export function offerCandidateReceivedMessage(event, fileItems) {
    const data = JSON.parse(event.data);
    console.log("Received message from offer candidate:", data);

    if (data.eventName === 'answerRequestsAllFiles' && Array.isArray(fileItems)) {
        fileItems.forEach((fileItem) => {
            queueFileTransfer(fileItem);
        });
    } else if (data.eventName === 'answerRequestsAFile') {
        const requestedPath = data.payload.path;
        console.log("Received file request for:", requestedPath);

        const fileItem = findItemByPath(fileItems, requestedPath);
        if (fileItem) {
            queueFileTransfer(fileItem);
        } else {
            console.warn("Requested file not found:", requestedPath);
        }
    }
}

let fileListText = "";
let currentTransfer = null;

export function answerCandidateReceivedMessage(event) {
    // Binary messages are file chunks, everything else is JSON
    if (event.data instanceof ArrayBuffer) {
        if (!currentTransfer) return;
        currentTransfer.chunks.push(event.data);
        currentTransfer.receivedSize += event.data.byteLength;
        const percent = Math.floor(currentTransfer.receivedSize / currentTransfer.size * 100);
        showDownloadStatus(`Downloading ${currentTransfer.name}: ${percent}%`);
        return;
    }

    const data = JSON.parse(event.data);
    console.log("Received message from offer candidate:", data);

    if (data.eventName === 'offerFileListPart') {
        fileListText += data.payload.text;
        if (data.payload.isLast) {
            showDownloadWithFileListScreen(JSON.parse(fileListText));
            fileListText = "";
        }
    } else if (data.eventName === 'fileMeta') {
        const { name, size, type } = data.payload;
        currentTransfer = { name, size, type, chunks: [], receivedSize: 0 };
        showDownloadStatus(`Downloading ${name}: 0%`);
    } else if (data.eventName === 'fileEnd') {
        if (!currentTransfer) {
            console.warn("fileEnd received without a fileMeta:", data.payload.name);
            return;
        }
        const { name, type, chunks } = currentTransfer;
        currentTransfer = null;
        downloadFileLocally(new Blob(chunks, { type }), name);
        showDownloadStatus(`Downloaded ${name}`);
    }
}
