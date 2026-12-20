import { getDataChannel } from "./webRTCConnection.js";
import { showDownloadWithFileListScreen, addFilesTransferredItem } from "./screens.js";
import { downloadFileLocally } from "./util.js";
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

    const sanitizedList = fileItems.map(sanitizeForTransfer);
    const data = JSON.stringify({
        eventName: 'offerFileList',
        payload: sanitizedList
    });

    dataChannel.send(data);
}

const maxBufferedAmount = 1024 * 1024;

// Sending faster than the network can deliver fills the data channel's buffer until send() throws
function waitForBufferSpace(dataChannel) {
	if (dataChannel.bufferedAmount <= maxBufferedAmount) return Promise.resolve();

	return new Promise((resolve, reject) => {
		const listeners = new AbortController();
		const options = { signal: listeners.signal };
		dataChannel.bufferedAmountLowThreshold = maxBufferedAmount / 4;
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

// Files are sent one at a time. Chunks are raw binary without a file name,
// so the receiver assumes that they belong to the latest fileMeta.
function queueFileTransfer(fileItem) {
	transferQueue = transferQueue
		.then(() => offerCandidateSendsFile(fileItem))
		.catch((error) => console.error("Could not send the file:", fileItem.name, error));
}

export async function offerCandidateSendsFile(fileItem) {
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
	}

	// Step 3: Tell the receiver that the file is complete
	dataChannel.send(JSON.stringify({
		eventName: "fileEnd",
		payload: { name }
	}));
}

export function answerCandidateRequestsAllFiles() {
    const dataChannel = getDataChannel();

    const data = JSON.stringify({
        eventName: 'answerRequestsAllFiles',
    });

    dataChannel.send(data);
}

export function answerCandidateRequestsAFile(path) {
    const dataChannel = getDataChannel();

    const data = JSON.stringify({
        eventName: 'answerRequestsAFile',
        payload: { path }
    });

    dataChannel.send(data);
}


// #######################################################
// Message Handling
// #######################################################

// Finds an item from its path through the folders, e.g. "photos/summer/beach.jpg"
function findItemByPath(items, path) {
    const [name, ...remainingNames] = path.split("/");
    const item = items.find((item) => item.name === name);
    if (!item || remainingNames.length === 0) return item;
    return findItemByPath(item.items || [], remainingNames.join("/"));
}

export function offerCandidateReceivedMessage(event, fileItems) {
    const data = JSON.parse(event.data);
    console.log("Received message from offer candidate:", data);

    if (data.eventName === 'answerRequestsAllFiles' && Array.isArray(fileItems)) {
        fileItems.forEach((fileItem) => {
            queueFileTransfer(fileItem);
            addFilesTransferredItem(fileItem.name);
        });
    } else if (data.eventName === 'answerRequestsAFile') {
        const requestedPath = data.payload.path;
        console.log("Received file request for:", requestedPath);

        const fileItem = findItemByPath(fileItems, requestedPath);
        if (fileItem) {
            queueFileTransfer(fileItem);
            addFilesTransferredItem(fileItem.name);
        } else {
            console.warn("Requested file not found:", requestedPath);
        }
    }
}

let currentTransfer = null;

export function answerCandidateReceivedMessage(event) {
    // Binary messages are file chunks, everything else is JSON
    if (event.data instanceof ArrayBuffer) {
        currentTransfer?.chunks.push(event.data);
        return;
    }

    const data = JSON.parse(event.data);
    console.log("Received message from offer candidate:", data);

    if (data.eventName === 'offerFileList') {
        showDownloadWithFileListScreen(data.payload);
    } else if (data.eventName === 'fileMeta') {
        const { name, type } = data.payload;
        currentTransfer = { name, type, chunks: [] };
    } else if (data.eventName === 'fileEnd') {
        if (!currentTransfer) {
            console.warn("fileEnd received without a fileMeta:", data.payload.name);
            return;
        }
        const { name, type, chunks } = currentTransfer;
        currentTransfer = null;
        downloadFileLocally(new Blob(chunks, { type }), name);
        console.log("Downloaded file:", name);
    }
}
