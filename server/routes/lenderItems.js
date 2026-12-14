import { Router } from "express";
import { getItems, createItem, toggleArchiveItem, updateItem, addItemPhotos, setItemManual } from "../controllers/lenderItemController.js";
import { getItemQrCode, getItemActiveReservation } from "../controllers/itemQrController.js";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { uploadItemPhotos, handleItemPhotoUploadErrors } from "../middleware/uploadItemPhotos.js";
import { uploadManualFile, handleManualUploadErrors } from "../middleware/uploadItemManual.js";


const router = Router();

router.post('/', requireAuth, requireRole('lender'), createItem)
router.get('/', requireAuth, requireRole('lender'), getItems)
router.get('/:id/qr', requireAuth, requireRole('lender'), getItemQrCode)
router.get('/:id/active-reservation', requireAuth, requireRole('lender'), getItemActiveReservation)
router.post('/:id/photos', requireAuth, requireRole('lender'), uploadItemPhotos, addItemPhotos, handleItemPhotoUploadErrors)
router.put('/:id/manual', requireAuth, requireRole('lender'), uploadManualFile, setItemManual, handleManualUploadErrors)
router.patch('/:id/archive', requireAuth, requireRole('lender'), toggleArchiveItem)
router.patch('/:id', requireAuth, requireRole('lender'), updateItem)

export default router;