import JSZip from "jszip";

function addItemsToZip(zip, items) {
	for (const item of items) {
		if (item.type === "folder") {
			addItemsToZip(zip.folder(item.name), item.items);
		} else {
			zip.file(item.name, item.blob);
		}
	}
}

export async function zipFolder(folder) {
	const zip = new JSZip();
	addItemsToZip(zip.folder(folder.name), folder.items);
	return await zip.generateAsync({ type: "blob" });
}
