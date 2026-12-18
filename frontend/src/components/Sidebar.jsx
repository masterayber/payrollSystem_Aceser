import { Fragment, useContext, useState } from "react";
import PropTypes from "prop-types";
import { useNavigate, useLocation } from "react-router-dom";
import { UserContext } from "../context/UserContext";
import { isAdminRole } from "../utils/roles";
import { showsApprovals } from "../utils/filingApprovals";
import { sidebarPayCount } from "../utils/payChangesPage";
import { viewAsMenu } from "../utils/viewAs";
import usePhoneMenu from "./usePhoneMenu";
import {
  IconLayoutDashboard,
  IconUserSquare,
  IconFileMinus,
  IconCashBanknote,
  IconMoneybag,
  IconTruck,
  IconClipboardList,
  IconBuildingWarehouse,
  IconTruckDelivery,
  IconChevronRight,
  IconCalendarPlus,
  IconCalendarMonth,
  IconFiles,
  IconGraph,
  IconSettings,
  IconUsersGroup,
  IconChecklist,
  IconShoppingCart,
  IconFileInvoice,
  IconFileCheck,
  IconCalculator,
  IconArrowsExchange,
  IconAdjustments,
  IconRubberStamp,
  IconReportMoney,
  IconMenu2,
  IconX,
} from "@tabler/icons-react";

// A page counts as showing on its own path and on paths below it (/employees/:userId)
const isPathActive = (pathname, path) =>
  pathname === path || pathname.startsWith(`${path}/`);

// allowedPages comes from the server. Until it has loaded, show the role's menu.
// A group with its own access key shows whole or not at all; a group without
// one (HR, Logistics) keeps the children whose page keys are allowed, and
// hides itself when none are. An item with no page tick (`noTick`: Approvals) is
// never dropped here; whoever builds the menu decides whether it is in it.
const filterByAccess = (items, allowedPages) => {
  if (!Array.isArray(allowedPages)) return items;

  return items.flatMap((item) => {
    if (item.noTick || allowedPages.includes(item.key)) return [item];
    if (!item.children) return [];

    const children = item.children.filter((child) =>
      allowedPages.includes(child.key),
    );
    return children.length ? [{ ...item, children }] : [];
  });
};

// Each logistics page has its own access key; the group key below only names
// the open/closed state (it is not an access key: see filterByAccess).
const logisticsPages = [
  {
    name: "Dashboard",
    key: "logistics-dashboard",
    path: "/logistics/dashboard",
    icon: <IconLayoutDashboard stroke={1.75} />,
  },
  {
    name: "Material Requests",
    key: "logistics-material-requests",
    path: "/logistics/material-requests",
    icon: <IconClipboardList stroke={1.75} />,
  },
  {
    name: "MR Approvals",
    key: "logistics-mr-approvals",
    path: "/logistics/mr-approvals",
    icon: <IconChecklist stroke={1.75} />,
  },
  {
    name: "Procurement Queue",
    key: "logistics-procurement",
    path: "/logistics/procurement",
    icon: <IconShoppingCart stroke={1.75} />,
  },
  {
    name: "Purchase Orders",
    key: "logistics-purchase-orders",
    path: "/logistics/purchase-orders",
    icon: <IconFileInvoice stroke={1.75} />,
  },
  {
    name: "PO Approvals",
    key: "logistics-po-approvals",
    path: "/logistics/po-approvals",
    icon: <IconFileCheck stroke={1.75} />,
  },
  {
    name: "Accounting",
    key: "logistics-accounting",
    path: "/logistics/accounting",
    icon: <IconCalculator stroke={1.75} />,
  },
  {
    name: "Deliveries",
    key: "logistics-deliveries",
    path: "/logistics/deliveries",
    icon: <IconTruckDelivery stroke={1.75} />,
  },
  {
    name: "Project Inventory",
    key: "logistics-inventory",
    path: "/logistics/inventory",
    icon: <IconBuildingWarehouse stroke={1.75} />,
  },
  {
    name: "Withdrawals and Transfers",
    key: "logistics-movements",
    path: "/logistics/movements",
    icon: <IconArrowsExchange stroke={1.75} />,
  },
];

const logisticsSetupPage = {
  name: "Setup",
  key: "logistics-setup",
  path: "/logistics/setup",
  icon: <IconAdjustments stroke={1.75} />,
};

const logisticsGroup = {
  name: "Logistics",
  key: "logistics",
  icon: <IconTruck stroke={1.75} />,
  children: logisticsPages,
};

// Setup is admin only
const adminLogisticsGroup = {
  ...logisticsGroup,
  children: [...logisticsPages, logisticsSetupPage],
};

// Shown by itself to an employee who holds or may hold an approval step (`approves`
// in the sign-in and /me replies); it has no page tick (plan decisions 10 and 20). The
// main account always has it, after Filing; an Admin account never (showsApprovals,
// Super Admin brief decided i and ii).
const approvalsPage = {
  name: "Approvals",
  key: "approvals",
  path: "/approvals",
  icon: <IconRubberStamp stroke={1.75} />,
  noTick: true,
};

function Sidebar({ role, allowedPages, seenUser = null }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { userData } = useContext(UserContext);

  const [openGroups, setOpenGroups] = useState({});
  // On a phone the sidebar is a panel opened by ☰ (usePhoneMenu.js)
  const menu = usePhoneMenu(location.key);

  const renderLink = (item, className = "sidebar-item") => {
    const isActive = isPathActive(location.pathname, item.path);
    return (
      <button
        type="button"
        key={item.key}
        className={`${className} ${isActive ? "active" : ""}`}
        aria-current={isActive ? "page" : undefined}
        onClick={() => {
          menu.close();
          navigate(item.path);
        }}
      >
        {item.icon}
        <span>{item.name}</span>
        {item.count > 0 && (
          <span className="sidebar-count" aria-label={`${item.count} waiting`}>
            {item.count}
          </span>
        )}
      </button>
    );
  };

  const userMenuItems = [
    {
      name: "Dashboard",
      key: "dashboard",
      path: "/dashboard",
      icon: <IconLayoutDashboard stroke={1.75} />,
    },
    {
      name: "Payroll",
      key: "payroll",
      path: "/payroll",
      icon: <IconMoneybag stroke={1.75} />,
    },
    {
      name: "Pay Slips",
      key: "payslips",
      path: "/payslips",
      icon: <IconCashBanknote stroke={1.75} />,
    },
    {
      name: "Attendance",
      key: "attendance",
      path: "/attendance",
      icon: <IconCalendarPlus stroke={1.75} />,
    },
    logisticsGroup,
    {
      name: "Calendar",
      key: "calendar",
      path: "/calendar",
      icon: <IconCalendarMonth stroke={1.75} />,
    },
    {
      name: "Filing",
      key: "filing",
      path: "/filing",
      icon: <IconFiles stroke={1.75} />,
    },
    ...(showsApprovals(userData) ? [approvalsPage] : []),
    {
      name: "Settings",
      key: "settings",
      path: "/settings",
      icon: <IconSettings stroke={1.75} />,
    },
  ];

  const adminMenuItems = [
    {
      name: "Dashboard",
      key: "admin-dashboard",
      path: "/admin-dashboard",
      icon: <IconLayoutDashboard stroke={1.75} />,
    },
    {
      // No access key of its own: each page keeps its own (see filterByAccess)
      name: "HR",
      key: "hr",
      icon: <IconUsersGroup stroke={1.75} />,
      children: [
        {
          name: "Employees",
          key: "employees",
          path: "/employees",
          icon: <IconUserSquare stroke={1.75} />,
        },
        {
          // With the Pay Changes tick (the main account always); its count is the pay
          // changes waiting on the viewer (PR C6 decision 1(a))
          name: "Pay Changes",
          key: "pay-changes",
          path: "/pay-changes",
          icon: <IconReportMoney stroke={1.75} />,
          count: sidebarPayCount(userData),
        },
        {
          name: "Deductions",
          key: "deductions",
          path: "/deductions",
          icon: <IconFileMinus stroke={1.75} />,
        },
        {
          name: "Pay Slips",
          key: "admin-payslips",
          path: "/admin-payslips",
          icon: <IconCashBanknote stroke={1.75} />,
        },
        {
          name: "Attendance",
          key: "admin-attendance",
          path: "/admin-attendance",
          icon: <IconCalendarPlus stroke={1.75} />,
        },
        {
          name: "Reports",
          key: "reports",
          path: "/reports",
          icon: <IconGraph stroke={1.75} />,
        },
      ],
    },
    adminLogisticsGroup,
    {
      name: "Calendar",
      key: "admin-calendar",
      path: "/admin-calendar",
      icon: <IconCalendarMonth stroke={1.75} />,
    },
    {
      name: "Filing",
      key: "admin-filing",
      path: "/admin-filing",
      icon: <IconFiles stroke={1.75} />,
    },
    ...(showsApprovals(userData) ? [approvalsPage] : []),
    {
      name: "Settings",
      key: "admin-settings",
      path: "/admin-settings",
      icon: <IconSettings stroke={1.75} />,
    },
  ];

  const roleMenuItems = isAdminRole(role) ? adminMenuItems : userMenuItems;

  // See as employee (SA4): the person's own menu, cut to the six seen pages, by that
  // person's page access; on a phone the same list is in the ☰ panel
  const menuItems = seenUser
    ? viewAsMenu(filterByAccess(userMenuItems, seenUser.allowedPages))
    : filterByAccess(roleMenuItems, allowedPages);

  return (
    <>
      {/* Phone only (CSS): ☰ at the left of the top bar, and the dimmed page */}
      <button
        type="button"
        ref={menu.buttonRef}
        className="phone-menu-button ui-v2"
        aria-label="Open menu"
        aria-expanded={menu.isOpen}
        aria-controls="app-menu"
        onClick={menu.open}
      >
        <IconMenu2 stroke={1.75} aria-hidden="true" />
      </button>
      <div
        className={`phone-menu-backdrop ui-v2 ${menu.isOpen ? "open" : ""}`}
        aria-hidden="true"
        onClick={menu.close}
      />
      <div
        ref={menu.panelRef}
        id="app-menu"
        className={`sidebar ui-v2 ${menu.isOpen ? "open" : ""}`}
        {...menu.panelProps}
      >
        <div className="company-container">
          <div className="aceser-logo-container">
            <img
              src="/assets/aceser-logo.png"
              alt="Company Logo"
              className="logo"
            />
          </div>
          <p>ACESER</p>
          {/* Phone only (CSS) */}
          <button
            type="button"
            ref={menu.closeRef}
            className="phone-menu-close"
            aria-label="Close menu"
            onClick={menu.close}
          >
            <IconX stroke={1.75} aria-hidden="true" />
          </button>
        </div>

        <nav className="sidebar-menu">
          {menuItems.map((item) => {
            if (!item.children) return renderLink(item);

            // A group starts open while one of its pages is showing, on a desktop and
            // in the phone's panel alike
            const hasActive = item.children.some((child) =>
              isPathActive(location.pathname, child.path),
            );
            const isOpen = openGroups[item.key] ?? hasActive;

            return (
              <Fragment key={item.key}>
                <button
                  type="button"
                  className={`sidebar-item sidebar-group ${
                    hasActive ? "has-active" : ""
                  }`}
                  aria-expanded={isOpen}
                  onClick={() =>
                    setOpenGroups((prev) => ({ ...prev, [item.key]: !isOpen }))
                  }
                >
                  {item.icon}
                  <span>{item.name}</span>
                  <IconChevronRight
                    className={`sidebar-chevron ${isOpen ? "open" : ""}`}
                    stroke={1.75}
                  />
                </button>
                {/* Always rendered so it can animate; CSS collapses it when closed */}
                <div className={`sidebar-submenu ${isOpen ? "open" : ""}`}>
                  <div className="sidebar-submenu-inner">
                    {item.children.map((child) =>
                      renderLink(child, "sidebar-item sidebar-subitem"),
                    )}
                  </div>
                </div>
              </Fragment>
            );
          })}
        </nav>
      </div>
    </>
  );
}

Sidebar.propTypes = {
  role: PropTypes.string,
  allowedPages: PropTypes.arrayOf(PropTypes.string),
  // The person the main account is seeing the portal as (MainLayout), or null
  seenUser: PropTypes.shape({
    allowedPages: PropTypes.arrayOf(PropTypes.string),
  }),
};

export default Sidebar;
