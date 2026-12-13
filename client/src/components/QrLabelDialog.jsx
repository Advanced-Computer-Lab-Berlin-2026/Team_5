import { useEffect, useState } from 'react';
import { downloadItemQrCode, getItemQrCode } from '../api/lenderItems.js';
import { useAction } from '../hooks/useAction.js';
import { AmberDialog } from './AmberDialog.jsx';
import { Button } from './Button.jsx';
import { Message } from './Message.jsx';
import { Spinner } from './Spinner.jsx';
import styles from './QrLabelDialog.module.css';

// Opens a print-only window with the label (QR code + item name) and prints it.
function printLabel(imageUrl, itemName) {
    const win = window.open('', '_blank', 'width=480,height=600');
    if (!win) return false;
    const doc = win.document;
    doc.title = `QR label - ${itemName}`;
    const style = doc.createElement('style');
    style.textContent = 'body{margin:0;display:grid;place-items:center;min-height:100vh;font-family:sans-serif;text-align:center}'
        + 'img{width:6cm;height:6cm}p{margin:.4cm 0 0;font-size:14pt;font-weight:600}small{display:block;font-size:9pt;color:#555}';
    const label = doc.createElement('div');
    const image = doc.createElement('img');
    image.src = imageUrl;
    image.alt = `QR label for ${itemName}`;
    const name = doc.createElement('p');
    name.textContent = itemName;
    const hint = doc.createElement('small');
    hint.textContent = 'ShareShed - scan when this item is returned';
    label.append(image, name, hint);
    doc.head.append(style);
    doc.body.append(label);
    image.onload = () => { win.focus(); win.print(); };
    return true;
}

// Lender: shows the QR label of one item, to print and stick on it. Scanning it later opens that item's
// confirm-return page (/lender/items/:id/return), so a return can be confirmed straight from the item.
// item stays set while the dialog plays its closing animation; open decides whether it shows.
export function QrLabelDialog({ open, item, onClose }) {
    const [image, setImage] = useState({ url: '', error: '' });
    const save = useAction();
    const itemId = item?._id;

    useEffect(() => {
        if (!open || !itemId) return undefined;
        let url = '';
        let cancelled = false;
        setImage({ url: '', error: '' });
        save.reset();
        getItemQrCode(itemId)
            .then((blob) => {
                if (cancelled) return;
                url = URL.createObjectURL(blob);
                setImage({ url, error: '' });
            })
            .catch((error) => { if (!cancelled) setImage({ url: '', error: error.message }); });
        // the image lives in memory as a blob URL, so free it when the dialog closes or moves to another item
        return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
    }, [open, itemId, save.reset]);

    const [printError, setPrintError] = useState('');
    function handlePrint() {
        setPrintError(printLabel(image.url, item.name) ? '' : 'Allow pop-ups for this site to print the label, or download it instead.');
    }

    return <AmberDialog open={open} label="QR label" onClose={onClose}>
        {item && <div className={styles.body}>
            <h2>QR label</h2>
            <p className={styles.text}>Print this and stick it on <strong>{item.name}</strong>. When the borrower brings it back, scan it with your phone to confirm the return.</p>
            <div className={styles.frame}>
                {image.url
                    ? <img src={image.url} alt={`QR label for ${item.name}`} className={styles.qr} />
                    : !image.error && <Spinner />}
            </div>
            <Message type="error">{image.error || printError || save.error}</Message>
            <div className={styles.buttons}>
                <Button disabled={!image.url} onClick={handlePrint}>Print</Button>
                <Button variant="secondary" disabled={!image.url} pending={save.pending}
                    onClick={() => save.run(() => downloadItemQrCode(item._id))}>Download PNG</Button>
                <Button variant="secondary" onClick={onClose}>Close</Button>
            </div>
        </div>}
    </AmberDialog>;
}
