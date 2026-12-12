import { Routes, Route } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/sonner";
import { RequireStaff, RequireSuperAdmin, RequireBorrower } from "@/components/route-guards";
import { useRealtimeSync } from "@/lib/data";

import OverviewPage from "./pages/Overview";
import LoansIndexPage from "./pages/LoansIndex";
import LoanDetailPage from "./pages/LoanDetail";
import BorrowersIndexPage from "./pages/BorrowersIndex";
import BorrowerDetailPage from "./pages/BorrowerDetail";
import PaymentsPage from "./pages/Payments";
import NotificationsPage from "./pages/Notifications";
import ActivityPage from "./pages/Activity";
import StaffPage from "./pages/Staff";
import DuesPage from "./pages/Dues";
import BranchesPage from "./pages/Branches";
import BranchDetailPage from "./pages/BranchDetail";
import AccountPage from "./pages/Account";
import LoginPage from "./pages/Login";
import PortalIndexPage from "./pages/PortalIndex";
import PortalStatementPage from "./pages/PortalStatement";
import { NotFoundPage } from "@/components/not-found";

export default function App() {
  const queryClient = useQueryClient();
  useRealtimeSync(queryClient);

  return (
    <>
      <Routes>
        <Route path="/login" element={<LoginPage />} />

        <Route
          path="/"
          element={
            <RequireStaff>
              <OverviewPage />
            </RequireStaff>
          }
        />
        <Route
          path="/dues"
          element={
            <RequireStaff>
              <DuesPage />
            </RequireStaff>
          }
        />
        <Route
          path="/loans"
          element={
            <RequireStaff>
              <LoansIndexPage />
            </RequireStaff>
          }
        />
        <Route
          path="/loans/:loanId"
          element={
            <RequireStaff>
              <LoanDetailPage />
            </RequireStaff>
          }
        />
        <Route
          path="/borrowers"
          element={
            <RequireStaff>
              <BorrowersIndexPage />
            </RequireStaff>
          }
        />
        <Route
          path="/borrowers/:borrowerId"
          element={
            <RequireStaff>
              <BorrowerDetailPage />
            </RequireStaff>
          }
        />
        <Route
          path="/payments"
          element={
            <RequireStaff>
              <PaymentsPage />
            </RequireStaff>
          }
        />
        <Route
          path="/notifications"
          element={
            <RequireStaff>
              <NotificationsPage />
            </RequireStaff>
          }
        />
        <Route
          path="/activity"
          element={
            <RequireSuperAdmin>
              <ActivityPage />
            </RequireSuperAdmin>
          }
        />
        <Route
          path="/staff"
          element={
            <RequireSuperAdmin>
              <StaffPage />
            </RequireSuperAdmin>
          }
        />
        <Route
          path="/branches"
          element={
            <RequireSuperAdmin>
              <BranchesPage />
            </RequireSuperAdmin>
          }
        />
        <Route
          path="/branches/:branchId"
          element={
            <RequireSuperAdmin>
              <BranchDetailPage />
            </RequireSuperAdmin>
          }
        />

        <Route
          path="/account"
          element={
            <RequireBorrower>
              <AccountPage />
            </RequireBorrower>
          }
        />

        <Route
          path="/portal"
          element={
            <RequireBorrower>
              <PortalIndexPage />
            </RequireBorrower>
          }
        />
        <Route
          path="/portal/statement"
          element={
            <RequireBorrower>
              <PortalStatementPage />
            </RequireBorrower>
          }
        />

        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      <Toaster />
    </>
  );
}
