import { Navigate, Route, Routes } from 'react-router-dom';
import { AdminLayout, Layout, ProtectedRoute } from './components';
import EntryPage from './pages/EntryPage.jsx';
import ChangePasswordPage from './pages/ChangePasswordPage.jsx';
import CatalogPage from './pages/CatalogPage.jsx';
import ItemDetailPage from './pages/ItemDetailPage.jsx';
import WishlistPage from './pages/WishlistPage.jsx';
import WalletPage from './pages/WalletPage.jsx';
import PointsPage from './pages/PointsPage.jsx';
import ProfilePage from './pages/ProfilePage.jsx';
import HouseholdPage from './pages/HouseholdPage.jsx';
import NoticesPage from './pages/NoticesPage.jsx';
import BecomeLenderPage from './pages/BecomeLenderPage.jsx';
import LenderItemsPage from './pages/LenderItemsPage.jsx';
import LenderItemFormPage from './pages/LenderItemFormPage.jsx';
import ItemReturnPage from './pages/ItemReturnPage.jsx';
import AdminUsersPage from './pages/AdminUsersPage.jsx';
import AdminItemsPage from './pages/AdminItemsPage.jsx';
import AdminLenderRequestsPage from './pages/AdminLenderRequestsPage.jsx';
import AdminLenderRequestPage from './pages/AdminLenderRequestPage.jsx';
import AdminCategoriesPage from './pages/AdminCategoriesPage.jsx';
import AdminCreateAdminPage from './pages/AdminCreateAdminPage.jsx';
import Cursor from './components/Cursor.jsx';
import NotificationsPage from './pages/NotificationsPage.jsx';
import ReservationPage from './pages/ReservationPage.jsx';
import AdminReportsPage from './pages/AdminReportsPage.jsx';
import AdminDamageCasePage from './pages/AdminDamageCasePage.jsx';
import MyBookingsPage from './pages/MyBookingsPage.jsx';
import BorrowListPage from './pages/BorrowListPage.jsx';
import MembershipPage from './pages/MembershipPage.jsx';
import SupportPage from './pages/SupportPage.jsx';
import WaitlistPage from './pages/WaitlistPage.jsx';
import AdminModerationPage from './pages/AdminModerationPage.jsx';
import AdminPromoCodesPage from './pages/AdminPromoCodesPage.jsx';
import AdminSupportPage from './pages/AdminSupportPage.jsx';
import LenderReservationsPage from './pages/LenderReservationsPage.jsx';
import EmailSettingsPage from './pages/EmailSettingsPage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';

export default function App() {
    return (
        <>
        <Cursor />
        <Routes>
            <Route element={<Layout />}>
                {/* anyone can browse; a login is only asked for when saving to the wishlist */}
                <Route path="/" element={<EntryPage />} />
                <Route path="/login" element={<EntryPage />} />
                <Route path="/register" element={<EntryPage />} />
                {/* resetting a password happens on the login card now, so the old address opens it there */}
                <Route path="/forgot-password" element={<Navigate to="/login" replace state={{ forgot: true }} />} />
                <Route path="/categories/:categoryId" element={<CatalogPage />} />
                <Route path="/items" element={<CatalogPage />} />
                <Route path="/items/:id" element={<ItemDetailPage />} />

                {/* any logged-in user */}
                <Route element={<ProtectedRoute />}>
                    <Route path="/wishlist" element={<WishlistPage />} />
                    <Route path="/wallet" element={<WalletPage />} />
                    <Route path="/notices" element={<NoticesPage />} />
                    <Route path="/change-password" element={<ChangePasswordPage />} />
                    <Route path="/notifications" element={<NotificationsPage />} />
                </Route>

                <Route element={<ProtectedRoute roles={['member', 'lender']} />}>
                    <Route path="/reservations/:id" element={<ReservationPage />} />
                    <Route path="/profile" element={<ProfilePage />} />
                    <Route path="/household" element={<HouseholdPage />} />
                    <Route path="/settings/email" element={<EmailSettingsPage />} />
                    <Route path="/bookings" element={<MyBookingsPage />} />
                    <Route path="/membership" element={<MembershipPage />} />
                    <Route path="/support" element={<SupportPage />} />
                    <Route path="/borrow-list" element={<BorrowListPage />} />
                    <Route path="/waitlist" element={<WaitlistPage />} />
                </Route>

                <Route element={<ProtectedRoute roles={['member']} />}>
                    <Route path="/become-lender" element={<BecomeLenderPage />} />
                    <Route path="/points" element={<PointsPage />} />
                </Route>

                <Route element={<ProtectedRoute roles={['lender']} />}>
                    <Route path="/reservations" element={<LenderReservationsPage />} />
                    <Route path="/lender/items" element={<LenderItemsPage />} />
                    <Route path="/lender/items/new" element={<LenderItemFormPage />} />
                    <Route path="/lender/items/:id/edit" element={<LenderItemFormPage />} />
                    {/* where an item's QR label leads (GET /api/lender/items/:id/qr) */}
                    <Route path="/lender/items/:id/return" element={<ItemReturnPage />} />
                </Route>

                <Route element={<ProtectedRoute roles={['admin']} />}>
                    <Route element={<AdminLayout />}>
                        <Route path="/admin" element={<AdminUsersPage />} />
                        <Route path="/admin/items" element={<AdminItemsPage />} />
                        <Route path="/admin/lender-requests" element={<AdminLenderRequestsPage />} />
                        <Route path="/admin/lender-requests/:username" element={<AdminLenderRequestPage />} />
                        <Route path="/admin/categories" element={<AdminCategoriesPage />} />
                        <Route path="/admin/create-admin" element={<AdminCreateAdminPage />} />
                        <Route path="/admin/reports" element={<AdminReportsPage />} />
                        <Route path="/admin/damage/:id" element={<AdminDamageCasePage />} />
                        <Route path="/admin/moderation" element={<AdminModerationPage />} />
                        <Route path="/admin/promo-codes" element={<AdminPromoCodesPage />} />
                        <Route path="/admin/support" element={<AdminSupportPage />} />
                    </Route>
                </Route>

                <Route path="*" element={<NotFoundPage />} />
            </Route>
        </Routes>
        </>
    );
}
