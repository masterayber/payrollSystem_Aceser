import { Fragment, useContext, useEffect, useRef, useState } from "react";
import PropTypes from "prop-types";
import { useNavigate, useLocation } from "react-router-dom";
import { UserContext } from "../context/UserContext";
import { isAdminRole } from "../utils/roles";
import { sidebarPayCount } from "../utils/payChangesPage";
import useStripMenu from "./useStripMenu";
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
// in the sign-in and /me replies); it has no page tick (plan decisions 10 and 20)
const approvalsPage = {
  name: "Approvals",
  key: "approvals",
  path: "/approvals",
  icon: <IconRubberStamp stroke={1.75} />,
  noTick: true,
};

function Sidebar({ role, allowedPages }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { userData } = useContext(UserContext);

  const [openGroups, setOpenGroups] = useState({});
  const sidebarRef = useRef(null);
  // On a phone (the strip) a group opens its pages in a drop-down panel
  const strip = useStripMenu(sidebarRef, location.pathname);

  // On a phone the menu is a strip that scrolls sideways: bring the page's item into
  // view (its group's item when the page is in a group's panel). Only the strip's own
  // sideways scroll moves, never the page. Runs again when the menu changes as the
  // account loads (Approvals shows only once it has).
  useEffect(() => {
    const bar = sidebarRef.current;
    const item =
      bar?.querySelector(".sidebar-group.has-active") ??
      bar?.querySelector(".sidebar-item.active");
    if (!item || bar.scrollWidth <= bar.clientWidth) return;
    const box = bar.getBoundingClientRect();
    const { left, right } = item.getBoundingClientRect();
    if (left < box.left) bar.scrollLeft -= box.left - left;
    else if (right > box.right) bar.scrollLeft += right - box.right;
  }, [location.pathname, allowedPages, userData?.approves]);

  const renderLink = (item, className = "sidebar-item") => {
    const isActive = isPathActive(location.pathname, item.path);
    return (
      <button
        type="button"
        key={item.key}
        className={`${className} ${isActive ? "active" : ""}`}
        aria-current={isActive ? "page" : undefined}
        onClick={() => navigate(item.path)}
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
    ...(userData?.approves === true ? [approvalsPage] : []),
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
    {
      name: "Settings",
      key: "admin-settings",
      path: "/admin-settings",
      icon: <IconSettings stroke={1.75} />,
    },
  ];

  const roleMenuItems = isAdminRole(role) ? adminMenuItems : userMenuItems;

  const menuItems = filterByAccess(roleMenuItems, allowedPages);

  return (
    <div ref={sidebarRef} className="sidebar ui-v2">
      <div className="company-container">
        <div className="aceser-logo-container">
          <img
            src="/assets/aceser-logo.png"
            alt="Company Logo"
            className="logo"
          />
        </div>
        <p>ACESER</p>
      </div>

      <nav className="sidebar-menu">
        {menuItems.map((item) => {
          if (!item.children) return renderLink(item);

          // A group starts open while one of its pages is showing (wide screens); on a
          // phone only its drop-down panel opens, one at a time
          const hasActive = item.children.some((child) =>
            isPathActive(location.pathname, child.path),
          );
          const isOpen = strip.isStrip
            ? strip.openKey === item.key
            : (openGroups[item.key] ?? hasActive);

          return (
            <Fragment key={item.key}>
              <button
                type="button"
                className={`sidebar-item sidebar-group ${
                  hasActive ? "has-active" : ""
                }`}
                aria-expanded={isOpen}
                {...strip.groupProps(item.key, () =>
                  setOpenGroups((prev) => ({ ...prev, [item.key]: !isOpen })),
                )}
              >
                {item.icon}
                <span>{item.name}</span>
                <IconChevronRight
                  className={`sidebar-chevron ${isOpen ? "open" : ""}`}
                  stroke={1.75}
                />
              </button>
              {/* Always rendered so it can animate; CSS collapses it when closed.
                  On a phone it is the group's drop-down panel. */}
              <div
                className={`sidebar-submenu ${isOpen ? "open" : ""}`}
                {...strip.panelProps(item.key)}
              >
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
  );
}

Sidebar.propTypes = {
  role: PropTypes.string,
  allowedPages: PropTypes.arrayOf(PropTypes.string),
};

export default Sidebar;
