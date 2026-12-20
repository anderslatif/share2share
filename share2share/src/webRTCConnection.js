import { offerCandidateSendsFileList, 
    offerCandidateReceivedMessage, answerCandidateReceivedMessage } from "./webRTCHandlers.js";
import { showLoadingFileListScreen, sharingConnectionFailedScreen, connectionFailedScreen } from "./screens.js";

import firebase from "firebase/compat/app";
import "firebase/compat/firestore";

const firebaseConfig = {
  apiKey: "AIzaSyDG7g9nhJrklCg5FAs9K5V7BJjNitA91YQ",
  authDomain: "share2share-webrtc.firebaseapp.com",
  projectId: "share2share-webrtc",
  storageBucket: "share2share-webrtc.firebasestorage.app",
  messagingSenderId: "1069598026521",
  appId: "1:1069598026521:web:c5cb394cb092b96684b388"
};


const app = firebase.initializeApp(firebaseConfig);
const firestore = firebase.firestore();

// Global state
let peerConnection;
let dataChannel;
let isOfferCandidate = false;
let hasSenderLeft = false;
let shareId;

const servers = {
  iceServers: [
    { urls: ['stun:stun1.l.google.com:19302', 'stun:stun2.l.google.com:19302'] },
  ]
};

export async function createOffer(fileItems) {    
    isOfferCandidate = true;
    shareId = window.location.pathname.split('/').pop();

    // Firestore
    const callDocument = firestore.collection('shares').doc(shareId);
    const offerCandidates = callDocument.collection('offerCandidates');
    const answerCandidates = callDocument.collection('answerCandidates');


    peerConnection = new RTCPeerConnection(servers);
    peerConnection.addEventListener("iceconnectionstatechange", () => {
    	if (peerConnection.iceConnectionState === "failed") {
    		console.error("ICE connection failed.");
    		sharingConnectionFailedScreen();
    	}
    });

    // Must be attached before setLocalDescription, which starts the ICE gathering
    peerConnection.onicecandidate = (event) => {
        if (event.candidate) {
            offerCandidates.add(event.candidate.toJSON()).catch(console.error);
        }
    };

    dataChannel = peerConnection.createDataChannel("files");
    dataChannel.onopen = () => {
        dataChannel.send(JSON.stringify({ eventName: "Connection established" }));
        console.log(fileItems);
        offerCandidateSendsFileList(fileItems);
    };
    dataChannel.onmessage = (event) => {
        offerCandidateReceivedMessage(event, fileItems);
    };

    const offerDescription = await peerConnection.createOffer();
    await peerConnection.setLocalDescription(offerDescription);

    await callDocument.set({ offer: { sdp: offerDescription.sdp, type: offerDescription.type } });

    const stopListeningForAnswer = callDocument.onSnapshot(async (snapshot) => {
        const answer = snapshot.data()?.answer;
        if (!answer) {
			return;
        }
        stopListeningForAnswer();

        try {
            await peerConnection.setRemoteDescription(answer);
        } catch (error) {
            console.error("Could not apply the answer:", error);
            sharingConnectionFailedScreen();
            return;
        }

        // Candidates can only be added once the answer is applied.
        // None are missed: a new listener first delivers all existing documents.
        answerCandidates.onSnapshot((candidatesSnapshot) => {
            candidatesSnapshot.docChanges().forEach((change) => {
                if (change.type === "added") {
                    peerConnection.addIceCandidate(change.doc.data()).catch(console.error);
                }
            });
        });
    });
}


export async function createAnswer() {
	const shareId = window.location.pathname.split('/').pop();

	const callDocument = firestore.collection("shares").doc(shareId);
	const offerCandidates = callDocument.collection("offerCandidates");
	const answerCandidates = callDocument.collection("answerCandidates");

	const callSnapshot = await callDocument.get();
	const data = callSnapshot.data();
	if (!data?.offer) {
		connectionFailedScreen("This share link does not exist.");
		return;
	}
	if (data.status === "closed") {
		connectionFailedScreen("The sender has already left the session.");
		return;
	}
	if (data.answer) {
		connectionFailedScreen("This share link has already been used.");
		return;
	}

	peerConnection = new RTCPeerConnection(servers);
	peerConnection.addEventListener("iceconnectionstatechange", () => {
		if (peerConnection.iceConnectionState === "failed") {
			console.error("ICE connection failed.");
			connectionFailedScreen();
		}
	});

	peerConnection.onicecandidate = (event) => {
		event.candidate && answerCandidates.add(event.candidate.toJSON());
	};

	peerConnection.ondatachannel = (event) => {
		showLoadingFileListScreen();
		dataChannel = event.channel;
		dataChannel.binaryType = "arraybuffer";
		dataChannel.onmessage = (event) => {
			answerCandidateReceivedMessage(event);
		};
		dataChannel.onclose = handleSenderLeft;
	};

	await peerConnection.setRemoteDescription(new RTCSessionDescription(callSnapshot.data().offer));

	const answerDescription = await peerConnection.createAnswer();
	await peerConnection.setLocalDescription(answerDescription);
	await callDocument.update({ answer: { type: answerDescription.type, sdp: answerDescription.sdp } });

	offerCandidates.onSnapshot((snapshot) => {
		snapshot.docChanges().forEach((change) => {
			if (change.type === "added") {
				peerConnection.addIceCandidate(new RTCIceCandidate(change.doc.data())).catch(console.error);
			}
		});
	});

	callDocument.onSnapshot((snapshot) => {
		const updated = snapshot.data();
		if (updated?.status === "closed") {
			handleSenderLeft();
		}
	});
}

// Called when the data channel closes and when Firestore reports the share as closed,
// so it has to make sure that the receiver is only told once
function handleSenderLeft() {
	if (hasSenderLeft) return;
	hasSenderLeft = true;
	peerConnection?.close();
	alert("The sender has just left the session.");
}

export function getDataChannel() {
    return dataChannel;
}

// Handle if the offer candidate peer leaves
// The Firestore update is best effort since the browser might not send it before the page is gone
window.addEventListener("pagehide", () => {
	if (isOfferCandidate && dataChannel) {
		dataChannel.close();
		firestore.collection('shares').doc(shareId).update({ status: 'closed' });
	}
});