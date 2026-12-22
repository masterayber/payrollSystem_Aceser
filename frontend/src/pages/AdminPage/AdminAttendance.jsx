import { useState, useRef, useContext, useEffect, useCallback } from "react";
import DatePicker from "react-datepicker";
import "react-datepicker/dist/react-datepicker.css";
import { IconSearch, IconCalendarClock, IconEdit } from "@tabler/icons-react";
import { EmployeeContext } from "../../context/EmployeeContext";
import { AttendanceContext } from "../../context/AttendanceContext";
import API from "../../api";
import EditEmployeeAttendanceModal from "../../components/Modals/EditEmployee/EditEmployeeAttendanceModal";
import "../../styles/AdminCSS/AdminAttendance.css";
import Pagination from "../../components/Pagination/Pagination";
import { hireDateKey, isPastLastWorkingDay } from "../../utils/employees";
import {
  formatFullMonthDate,
  isWeekendKey,
  isWeekendLeave,
} from "../../utils/dateFormatter";
import { manilaToday } from "../../utils/cutoff";
import { manilaDayKey } from "../../utils/filingApprovals";
import { pickedDayKey, pickerDateFor } from "../../utils/attendanceEdit";

const AdminAttendance = () => {
  const { employeeData } = useContext(EmployeeContext);
  const { attendanceData, setAttendanceData } = useContext(AttendanceContext);
  const [searchQuery, setSearchQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  // The day shown, as "YYYY-MM-DD": it opens on today in Manila (before 08:00 there,
  // UTC is still on the day before). The server is asked for this day and an edit
  // saves to it.
  const [selectedDay, setSelectedDay] = useState(manilaToday);
  const [isDatePickerOpen, setIsDatePickerOpen] = useState(false);
  const [selectedEmployee, setSelectedEmployee] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const datePickerRef = useRef(null);
  const itemsPerPage = 7;

  const toggleDatePicker = (e) => {
    e.stopPropagation();
    setIsDatePickerOpen(!isDatePickerOpen);
    datePickerRef.current.setOpen(!isDatePickerOpen);
  };

  // Today in Manila, once per render
  const todayKey = manilaToday();
  const isToday = selectedDay === todayKey;
  const isFutureDate = selectedDay > todayKey;

  const calculateBehavior = (timeIn, timeOut, isBeforeHired) => {
    // A time of the selected day in Manila, so "now" is compared in Manila too
    const at = (time) => new Date(`${selectedDay}T${time}+08:00`);
    const shiftStart = at("08:00:00");
    const shiftEnd = at("17:00:00");
    const lateThreshold = new Date(shiftStart.getTime() + 1 * 60 * 1000);
    const now = new Date();

    if (isBeforeHired) return "Not Hired Yet";
    if (isWeekendKey(selectedDay)) return "Weekend";

    if (!timeIn) {
      if (isFutureDate) return "";
      if (isToday) {
        return now >= shiftEnd ? "Absent" : "";
      }
      return "Absent";
    }

    const timeInDate = at(timeIn);

    // Timed in, no time out: still at work today; another day has no time out. (It
    // used to compare the time in's UTC day, which before 08:00 is the day before.)
    // The table sends "No Record" for a missing time out on today and past days, so
    // only a future day reaches this.
    if (!timeOut) {
      return isToday ? "On-time" : "No Time Out";
    }

    const timeOutDate = at(timeOut);
    const halfDayMorningOut = at("13:00:00");
    if (timeInDate <= shiftStart && timeOutDate <= halfDayMorningOut) {
      return "Half-Day";
    }

    const halfDayAfternoonInStart = at("10:00:00");
    const halfDayAfternoonInEnd = at("13:00:00");
    if (
      timeInDate >= halfDayAfternoonInStart &&
      timeInDate <= halfDayAfternoonInEnd
    ) {
      return "Half-Day";
    }

    if (timeInDate >= lateThreshold) return "Late";
    if (timeOutDate < shiftEnd) return "Early Out";

    return "On-Time";
  };

  const getDisplayedBehavior = (employee) => {
    // A weekend On-Leave row falls through to "Weekend" and is not counted
    const leaveBehavior = employee.attendanceRecord?.behavior;
    if (
      leaveBehavior === "On-Leave" &&
      !isWeekendLeave(employee.date, leaveBehavior)
    ) {
      return "On-Leave";
    }

    return calculateBehavior(
      employee.timeIn,
      employee.timeOut,
      employee.isBeforeHired,
    );
  };

  const fetchAttendanceByDate = useCallback(async () => {
    try {
      const res = await API.get("/api/attendance/attendance", {
        params: { date: selectedDay },
      });
      setAttendanceData(res.data);
    } catch (error) {
      console.error("Error fetching attendance data:", error);
    }
  }, [selectedDay, setAttendanceData]);

  useEffect(() => {
    fetchAttendanceByDate();
  }, [fetchAttendanceByDate]);

  // A record's `date` is UTC midnight of its day; read in Manila it is the same day
  const getAttendanceForEmployee = (employeeId) =>
    (attendanceData || []).find(
      (record) =>
        record.userId === employeeId && manilaDayKey(record.date) === selectedDay,
    );

  const filteredEmployees = (employeeData || [])
    .filter((employee) => !isPastLastWorkingDay(employee, selectedDay))
    .map((employee) => {
      // "Not Hired Yet" only before the start date (createdAt when there is
      // none); days after it with no record show as missing, for Edit Attendance
      const hireKey = hireDateKey(employee);
      const isBeforeHired = Boolean(hireKey) && selectedDay < hireKey;
      const attendanceRecord = getAttendanceForEmployee(employee._id);
      const isWeekend = isWeekendKey(selectedDay);

      const timeIn = isBeforeHired
        ? "--:--"
        : isWeekend
          ? ""
          : attendanceRecord?.timeIn || "";
      const timeOut = isBeforeHired
        ? "--:--"
        : isWeekend
          ? ""
          : attendanceRecord?.timeIn
            ? attendanceRecord?.timeOut || (isFutureDate ? "" : "No Record")
            : "";

      return {
        _id: employee._id,
        id: employee.employeeId,
        firstName: employee.firstName,
        lastName: employee.lastName,
        date: selectedDay,
        timeIn,
        timeOut,
        isBeforeHired,
        attendanceRecord,
      };
    })
    .filter((employee) => {
      if (!employee) return false;
      return (
        employee.id?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        employee.firstName?.toLowerCase().includes(searchQuery.toLowerCase()) ||
        employee.lastName?.toLowerCase().includes(searchQuery.toLowerCase())
      );
    });

  const totalPages = Math.ceil(filteredEmployees.length / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const currentEmployees = filteredEmployees.slice(
    startIndex,
    startIndex + itemsPerPage,
  );

  const handleEditClick = (employeeData) => {
    setSelectedEmployee(employeeData);
    setIsEditModalOpen(true);
  };

  const handleUpdateAttendance = async () => {
    await fetchAttendanceByDate();
  };

  return (
    <div className="main-content admin-attendance-page ui-v2">
      <div className="data-card-container admin-attendance-summary">
        <div className="data-card attendance-metric-card">
          <div className="message-container">
            <div className="data-title">On-Time</div>
            <div className="data-value">
              {
                filteredEmployees.filter(
                  (emp) => getDisplayedBehavior(emp) === "On-Time",
                ).length
              }
            </div>
          </div>
        </div>

        <div className="data-card attendance-metric-card">
          <div className="message-container">
            <div className="data-title">Late</div>
            <div className="data-value">
              {
                filteredEmployees.filter(
                  (emp) => getDisplayedBehavior(emp) === "Late",
                ).length
              }
            </div>
          </div>
        </div>

        <div className="data-card attendance-metric-card">
          <div className="message-container">
            <div className="data-title">Half-Day</div>
            <div className="data-value">
              {
                filteredEmployees.filter(
                  (emp) => getDisplayedBehavior(emp) === "Half-Day",
                ).length
              }
            </div>
          </div>
        </div>

        <div className="data-card attendance-metric-card">
          <div className="message-container">
            <div className="data-title">Absent</div>
            <div className="data-value">
              {
                filteredEmployees.filter(
                  (emp) => getDisplayedBehavior(emp) === "Absent",
                ).length
              }
            </div>
          </div>
        </div>

        <div className="data-card attendance-metric-card">
          <div className="message-container">
            <div className="data-title">On-Leave</div>
            <div className="data-value">
              {
                filteredEmployees.filter(
                  (emp) => getDisplayedBehavior(emp) === "On-Leave",
                ).length
              }
            </div>
          </div>
        </div>
      </div>
      <div className="table-tooltip attendance-toolbar">
        <div className="search-container attendance-search">
          <span className="icon-container">
            <IconSearch stroke={2} className="icon" />
          </span>

          <input
            type="text"
            aria-label="Search employees"
            placeholder="Search employees"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setCurrentPage(1);
            }}
          />
        </div>

        <div className="date-picker-container attendance-date-picker">
          <DatePicker
            selected={pickerDateFor(selectedDay)}
            onChange={(date) => {
              // The picked day as the calendar shows it; a cleared box keeps the day
              const dayKey = pickedDayKey(date);
              if (dayKey) setSelectedDay(dayKey);
              setIsDatePickerOpen(false);
            }}
            dateFormat="MM-dd-yyyy"
            aria-label="Attendance date"
            className="date-picker"
            ref={datePickerRef}
            onClickOutside={() => setIsDatePickerOpen(false)}
          />
          <IconCalendarClock
            stroke={2}
            className="calendar-icon"
            onClick={toggleDatePicker}
            aria-hidden="true"
          />
        </div>
      </div>

      <div className="data-card attendance-table-card">
        <div className="user-track-title">
          <p>
            Daily Attendance ({formatFullMonthDate(pickerDateFor(selectedDay))})
          </p>
        </div>

        <div className="table admin-attendance-table">
          <div className="table-header">
            <article className="table-header-container">
              <p>Employee ID</p>
            </article>
            <article className="table-header-container">
              <p>Employee Last Name</p>
            </article>
            <article className="table-header-container">
              <p>Employee First Name</p>
            </article>
            <article className="table-header-container">
              <p>Time IN</p>
            </article>
            <article className="table-header-container">
              <p>Time OUT</p>
            </article>
            <article className="table-header-container">
              <p>Behavior</p>
            </article>
            <article className="table-header-container">
              <p>Action</p>
            </article>
          </div>
          {currentEmployees.map((employeeData, index) => {
            const behavior = getDisplayedBehavior(employeeData);

            return (
              <div className="table-content" key={index}>
                <article className="table-content-container">
                  <p>{employeeData.id}</p>
                </article>
                <article className="table-content-container">
                  <p>{employeeData?.lastName}</p>
                </article>
                <article className="table-content-container">
                  <p>{employeeData.firstName}</p>
                </article>
                <article className="table-content-container">
                  <p>{employeeData.timeIn}</p>
                </article>
                <article className="table-content-container">
                  <p>{employeeData.timeOut}</p>
                </article>
                <article className="table-content-container">
                  <p>
                    <span
                      className="attendance-behavior badge"
                      data-behavior={behavior}
                      data-tone={
                        {
                          "On-Time": "success",
                          "On-time": "success",
                          Late: "warning",
                          Absent: "danger",
                          "No Time Out": "danger",
                          "On-Leave": "info",
                        }[behavior]
                      }
                    >
                      {behavior}
                    </span>
                  </p>
                </article>
                <article className="table-content-container">
                  <button
                    type="button"
                    className="btn action-button secondary small"
                    aria-label={`Edit attendance for ${employeeData.firstName} ${employeeData.lastName}`}
                    title="Edit attendance"
                    onClick={() => handleEditClick(employeeData)}
                  >
                    <IconEdit stroke={2} />
                  </button>
                </article>
              </div>
            );
          })}
        </div>

        {filteredEmployees.length === 0 && (
          <p className="no-data">
            No employees found for {selectedDay}.
          </p>
        )}
      </div>

      <Pagination
        totalPages={totalPages}
        currentPage={currentPage}
        onPageChange={setCurrentPage}
      />

      {isEditModalOpen && selectedEmployee && (
        <EditEmployeeAttendanceModal
          employee={selectedEmployee}
          onClose={() => setIsEditModalOpen(false)}
          onUpdateAttendance={handleUpdateAttendance}
        />
      )}
    </div>
  );
};

export default AdminAttendance;
