import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { PhoenixLogo } from '@/components/brand/PhoenixLogo';

interface ProtectedRouteProps {
  children: React.ReactNode;
}

export const ProtectedRoute: React.FC<ProtectedRouteProps> = ({ children }) => {
  const { user, loading, isAuthenticated, isSuperAdmin } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen bg-[#080B14] flex flex-col items-center justify-center gap-4">
        <PhoenixLogo size="lg" />
        <div className="w-40 h-1 rounded-full bg-white/10 overflow-hidden">
          <div className="h-full w-1/2 bg-[#F59E0B] animate-pulse rounded-full" />
        </div>
        <p className="text-xs text-[#94A3B8]">Verifying Super Admin session…</p>
      </div>
    );
  }

  if (!isAuthenticated || !user || !isSuperAdmin) {
    return <Navigate to="/admin/login" state={{ from: location.pathname }} replace />;
  }

  return <>{children}</>;
};
