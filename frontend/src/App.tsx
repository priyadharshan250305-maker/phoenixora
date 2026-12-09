import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '@/context/AuthContext';
import { ToastProvider } from '@/context/ToastContext';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { StudioLayout } from '@/components/layout/StudioLayout';

// Public & Auth Pages
import { HomePage } from '@/pages/public/HomePage';
import { FeaturesPage } from '@/pages/public/FeaturesPage';
import { PricingPage } from '@/pages/public/PricingPage';
import { AboutPage } from '@/pages/public/AboutPage';
import { ContactPage } from '@/pages/public/ContactPage';
import { PrivacyPolicyPage, TermsPage } from '@/pages/public/LegalPages';
import { ClientGalleryPortalPage } from '@/pages/public/ClientGalleryPortalPage';
import { PublicTransferPage } from '@/pages/public/PublicTransferPage';
import { PublicFlipbookPage } from '@/pages/public/PublicFlipbookPage';
import {
  ForgotPasswordPage,
  LoginPage,
  RegisterPage,
  ResetPasswordPage,
  VerifyEmailPage,
} from '@/pages/auth/AuthPages';

// Protected Studio Workspace
import { StudioDashboardPage } from '@/pages/studio/StudioDashboardPage';
import { ClientGalleriesPage } from '@/pages/studio/ClientGalleriesPage';
import { GalleryDetailPage } from '@/pages/studio/GalleryDetailPage';
import { StudioCrmPage } from '@/pages/studio/StudioCrmPage';
import { EventsManagementPage } from '@/pages/studio/EventsManagementPage';
import { InvoicesManagementPage } from '@/pages/studio/InvoicesManagementPage';
import { StorageManagementPage } from '@/pages/studio/StorageManagementPage';
import { FileTransferPage } from '@/pages/studio/FileTransferPage';
import { FlipbooksPage } from '@/pages/studio/FlipbooksPage';
import { BillingSubscriptionPage } from '@/pages/studio/BillingSubscriptionPage';
import { AdminLoginPage } from '@/pages/admin/AdminLoginPage';
import { SuperAdminPanelPage } from '@/pages/admin/SuperAdminPanelPage';

export const App: React.FC = () => {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <Routes>
            {/* Public Marketing & Legal Pages */}
            <Route path="/" element={<HomePage />} />
            <Route path="/features" element={<FeaturesPage />} />
            <Route path="/pricing" element={<PricingPage />} />
            <Route path="/about" element={<AboutPage />} />
            <Route path="/contact" element={<ContactPage />} />
            <Route path="/privacy" element={<PrivacyPolicyPage />} />
            <Route path="/terms" element={<TermsPage />} />

            {/* Auth Pages */}
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/verify-email" element={<VerifyEmailPage />} />

            {/* Public Client Gallery & Transfer Portals */}
            <Route path="/g/:shareToken" element={<ClientGalleryPortalPage />} />
            <Route path="/gallery/:shareToken" element={<ClientGalleryPortalPage />} />
            <Route path="/t/:shareToken" element={<PublicTransferPage />} />
            <Route path="/f/:shareToken" element={<PublicFlipbookPage />} />

            {/* Protected Studio Workspace */}
            <Route
              path="/studio"
              element={
                <ProtectedRoute>
                  <StudioLayout />
                </ProtectedRoute>
              }
            >
              <Route index element={<Navigate to="/studio/dashboard" replace />} />
              <Route path="dashboard" element={<StudioDashboardPage />} />
              <Route path="photos" element={<Navigate to="/studio/galleries" replace />} />
              <Route path="galleries" element={<ClientGalleriesPage />} />
              <Route path="galleries/:id" element={<GalleryDetailPage />} />
              <Route path="events" element={<EventsManagementPage />} />
              <Route path="invoices" element={<InvoicesManagementPage />} />
              <Route path="bookings" element={<StudioCrmPage initialTab="bookings" />} />
              <Route path="crm" element={<StudioCrmPage />} />
              <Route path="storage" element={<StorageManagementPage />} />
              <Route path="transfers" element={<FileTransferPage />} />
              <Route path="flipbooks" element={<FlipbooksPage />} />
              <Route path="billing" element={<BillingSubscriptionPage />} />
            </Route>

            {/* Super Admin Console */}
            <Route path="/admin/login" element={<AdminLoginPage />} />
            <Route
              path="/admin"
              element={
                <ProtectedRoute allowedRoles={['super_admin']} redirectTo="/admin/login">
                  <SuperAdminPanelPage />
                </ProtectedRoute>
              }
            />

            {/* Fallback */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
};

export default App;
