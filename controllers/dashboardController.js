import db from '../config/database.js';
import { getBranchFilter } from '../utils/branchHelper.js';

export const getAdmin = async (req, res, next) => {
  try {
    const branchId = getBranchFilter(req);
    const branchFilter = branchId ? ' AND branch_id = ?' : '';
    const branchClassFilter = branchId ? ' AND c.branch_id = ?' : '';
    const params = branchId ? [branchId] : [];

    // Stats with branch filter
    const [[students]] = await db.query(`SELECT COUNT(*) as total, SUM(status = 'active') as active, SUM(status = 'pending') as pending FROM students WHERE 1=1${branchFilter}`, params);
    const [[classes]] = await db.query(`SELECT COUNT(*) as total, SUM(status = 'active') as active FROM classes WHERE 1=1${branchFilter}`, params);
    
    // Leads stats (thay cho trials + experiences)
    const [[leads]] = await db.query(`
      SELECT COUNT(*) as total, 
        SUM(status = 'scheduled') as scheduled,
        SUM(status = 'waiting') as waiting,
        SUM(status = 'trial') as trial,
        SUM(status = 'converted') as converted,
        SUM(scheduled_date = CURDATE() AND status IN ('scheduled', 'trial')) as today
      FROM leads WHERE 1=1${branchFilter}`, params);
    
    // Sessions via class
    const [[sessions]] = await db.query(
      `SELECT COUNT(*) as total, SUM(s.session_date = CURDATE()) as today, SUM(s.attendance_submitted = 1) as submitted 
       FROM sessions s JOIN classes c ON s.class_id = c.id WHERE 1=1${branchClassFilter}`, params
    );

    // Users (no branch filter for admins viewing all)
    const [[teachers]] = await db.query("SELECT COUNT(*) as total FROM users u JOIN roles r ON u.role_id = r.id WHERE r.name = 'TEACHER' AND u.is_active = 1");
    const [[cms]] = await db.query("SELECT COUNT(*) as total FROM users u JOIN roles r ON u.role_id = r.id WHERE r.name = 'CM' AND u.is_active = 1");
    const [[sales]] = await db.query("SELECT COUNT(*) as total FROM users u JOIN roles r ON u.role_id = r.id WHERE r.name = 'SALE' AND u.is_active = 1");
    const [[assignments]] = await db.query(`SELECT COUNT(*) as total FROM assignments a JOIN classes c ON a.class_id = c.id WHERE 1=1${branchClassFilter}`, params);

    // Branch stats
    let branchStats = [];
    try {
      const [stats] = await db.query(`SELECT * FROM v_branch_stats`);
      branchStats = stats;
    } catch (e) { /* view may not exist */ }

    // Recent data with branch filter
    const [recentStudents] = await db.query(
      `SELECT s.id, s.full_name, s.student_code, s.created_at, b.code as branch_code 
       FROM students s JOIN branches b ON s.branch_id = b.id 
       WHERE 1=1${branchFilter.replace('branch_id', 's.branch_id')} ORDER BY s.created_at DESC LIMIT 5`, params
    );
    
    // Recent leads (thay cho recentExperiences)
    const [recentLeads] = await db.query(
      `SELECT l.id, l.code, l.student_name, l.customer_phone, DATE_FORMAT(l.scheduled_date, '%Y-%m-%d') as scheduled_date, 
              l.scheduled_time, l.status, l.trial_sessions_attended, l.trial_sessions_max, s.name as subject_name, b.code as branch_code
       FROM leads l 
       LEFT JOIN subjects s ON l.subject_id = s.id 
       JOIN branches b ON l.branch_id = b.id
       WHERE l.status IN ('scheduled', 'waiting', 'trial')${branchFilter.replace('branch_id', 'l.branch_id')}
       ORDER BY CASE WHEN l.status = 'waiting' THEN 0 ELSE 1 END, l.scheduled_date, l.scheduled_time LIMIT 8`, params
    );
    
    const [todaySessions] = await db.query(
      `SELECT s.id, s.session_number, s.start_time, s.end_time, s.attendance_submitted, c.class_name, t.full_name as teacher_name, b.code as branch_code
       FROM sessions s 
       JOIN classes c ON s.class_id = c.id 
       JOIN branches b ON c.branch_id = b.id
       LEFT JOIN users t ON c.teacher_id = t.id
       WHERE s.session_date = CURDATE()${branchClassFilter} ORDER BY b.code, s.start_time LIMIT 10`, params
    );
    
    // Pending students (chờ CM xếp lớp)
    const [pendingStudents] = await db.query(
      `SELECT s.id, s.full_name, s.student_code, s.parent_phone, s.created_at, b.code as branch_code, sub.name as subject_name
       FROM students s 
       JOIN branches b ON s.branch_id = b.id
       LEFT JOIN subjects sub ON s.subject_id = sub.id
       WHERE s.status = 'pending'${branchFilter.replace('branch_id', 's.branch_id')} 
       ORDER BY s.created_at DESC LIMIT 5`, params
    );

    res.json({ 
      success: true, 
      data: { 
        students, classes, teachers: teachers.total, cms: cms.total, sales: sales.total,
        leads, sessions, assignments: assignments.total, branchStats,
        recentStudents, recentLeads, todaySessions, pendingStudents
      } 
    });
  } catch (error) { next(error); }
};

export const getSale = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const branchId = getBranchFilter(req);
    const branchFilter = branchId ? ' AND branch_id = ?' : '';
    const params = branchId ? [userId, branchId] : [userId];

    const [[students]] = await db.query(`SELECT COUNT(*) as total, SUM(status = 'active') as active FROM students WHERE sale_id = ?${branchFilter}`, params);
    
    // Leads stats
    const [[leads]] = await db.query(
      `SELECT COUNT(*) as total, 
        SUM(status = 'scheduled') as scheduled,
        SUM(status = 'waiting') as waiting,
        SUM(status = 'trial') as trial,
        SUM(status = 'converted') as converted,
        SUM(scheduled_date = CURDATE() AND status IN ('scheduled', 'trial')) as today
       FROM leads WHERE sale_id = ?${branchFilter}`, params
    );
    
    // Today's leads
    const [todayLeads] = await db.query(
      `SELECT l.id, l.code, l.student_name, l.customer_name, l.customer_phone, l.scheduled_time, l.status, 
              l.trial_sessions_attended, l.trial_sessions_max, s.name as subject_name, b.code as branch_code
       FROM leads l 
       LEFT JOIN subjects s ON l.subject_id = s.id
       JOIN branches b ON l.branch_id = b.id
       WHERE l.sale_id = ? AND l.scheduled_date = CURDATE()${branchFilter} ORDER BY l.scheduled_time`, params
    );
    
    // Waiting leads (cần action)
    const [waitingLeads] = await db.query(
      `SELECT l.id, l.code, l.student_name, l.customer_phone, l.trial_sessions_attended, l.trial_sessions_max, 
              s.name as subject_name, b.code as branch_code
       FROM leads l 
       LEFT JOIN subjects s ON l.subject_id = s.id
       JOIN branches b ON l.branch_id = b.id
       WHERE l.sale_id = ? AND l.status = 'waiting'${branchFilter} ORDER BY l.updated_at DESC LIMIT 10`, params
    );
    
    // Trial leads
    const [trialLeads] = await db.query(
      `SELECT l.id, l.code, l.student_name, l.customer_phone, l.trial_sessions_attended, l.trial_sessions_max, 
              DATE_FORMAT(l.scheduled_date, '%Y-%m-%d') as scheduled_date, s.name as subject_name, b.code as branch_code
       FROM leads l 
       LEFT JOIN subjects s ON l.subject_id = s.id
       JOIN branches b ON l.branch_id = b.id
       WHERE l.sale_id = ? AND l.status = 'trial'${branchFilter} ORDER BY l.scheduled_date LIMIT 10`, params
    );

    res.json({ success: true, data: { students, leads, todayLeads, waitingLeads, trialLeads } });
  } catch (error) { next(error); }
};

export const getTeacher = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const branchId = getBranchFilter(req);
    const branchFilter = branchId ? ' AND c.branch_id = ?' : '';
    const params = branchId ? [userId, branchId] : [userId];
    const params2 = branchId ? [userId, userId, branchId] : [userId, userId];

    const [classes] = await db.query(
      `SELECT c.id, c.class_name, c.class_code, c.study_days, c.start_time, c.end_time, s.name as subject_name, l.name as level_name, b.name as branch_name,
              (SELECT COUNT(*) FROM class_students WHERE class_id = c.id AND status = 'active') as student_count
       FROM classes c
       LEFT JOIN subjects s ON c.subject_id = s.id
       LEFT JOIN levels l ON c.level_id = l.id
       JOIN branches b ON c.branch_id = b.id
       WHERE c.teacher_id = ? AND c.status = 'active'${branchFilter}`, params
    );
    const [todaySessions] = await db.query(
      `SELECT s.id, s.session_number, s.start_time, s.end_time, s.attendance_submitted, c.class_name, c.id as class_id, b.name as branch_name,
              (SELECT COUNT(*) FROM class_students WHERE class_id = c.id AND status = 'active') as student_count
       FROM sessions s
       JOIN classes c ON s.class_id = c.id
       JOIN branches b ON c.branch_id = b.id
       WHERE (c.teacher_id = ? OR s.substitute_teacher_id = ?) AND s.session_date = CURDATE()${branchFilter}
       ORDER BY s.start_time`, params2
    );
    
    const statsParams = branchId ? [userId, branchId, userId, branchId, userId, branchId, userId, branchId] : [userId, userId, userId, userId];
    const [[stats]] = await db.query(
      `SELECT 
        (SELECT COUNT(*) FROM classes c WHERE teacher_id = ? AND status = 'active'${branchFilter}) as total_classes,
        (SELECT COUNT(DISTINCT cs.student_id) FROM class_students cs JOIN classes c ON cs.class_id = c.id WHERE c.teacher_id = ? AND cs.status = 'active'${branchFilter}) as total_students,
        (SELECT COUNT(*) FROM sessions s JOIN classes c ON s.class_id = c.id WHERE c.teacher_id = ? AND s.session_date = CURDATE()${branchFilter}) as today_sessions,
        (SELECT COUNT(*) FROM assignments a JOIN classes c ON a.class_id = c.id WHERE c.teacher_id = ?${branchFilter}) as total_assignments
      `, statsParams
    );
    
    const [pendingAttendance] = await db.query(
      `SELECT s.id, s.session_number, DATE_FORMAT(s.session_date, '%Y-%m-%d') as session_date, c.class_name, b.name as branch_name
       FROM sessions s 
       JOIN classes c ON s.class_id = c.id
       JOIN branches b ON c.branch_id = b.id
       WHERE c.teacher_id = ? AND s.attendance_submitted = 0 AND s.session_date <= CURDATE()${branchFilter}
       ORDER BY s.session_date DESC LIMIT 5`, params
    );

    res.json({ success: true, data: { classes, todaySessions, stats, pendingAttendance } });
  } catch (error) { next(error); }
};

export const getCM = async (req, res, next) => {
  try {
    const userId = req.user.id;
    const branchId = getBranchFilter(req);
    const branchFilter = branchId ? ' AND c.branch_id = ?' : '';
    const params = branchId ? [userId, branchId] : [userId];

    const [classes] = await db.query(
      `SELECT c.id, c.class_name, c.class_code, c.study_days, c.start_time, s.name as subject_name, t.full_name as teacher_name, b.name as branch_name,
              (SELECT COUNT(*) FROM class_students WHERE class_id = c.id AND status = 'active') as student_count
       FROM classes c
       LEFT JOIN subjects s ON c.subject_id = s.id
       LEFT JOIN users t ON c.teacher_id = t.id
       JOIN branches b ON c.branch_id = b.id
       WHERE c.cm_id = ? AND c.status = 'active'${branchFilter}`, params
    );
    
    const statsParams = branchId ? [userId, branchId, userId, branchId] : [userId, userId];
    const [[stats]] = await db.query(
      `SELECT 
        (SELECT COUNT(*) FROM classes c WHERE cm_id = ? AND status = 'active'${branchFilter}) as total_classes,
        (SELECT COUNT(DISTINCT cs.student_id) FROM class_students cs JOIN classes c ON cs.class_id = c.id WHERE c.cm_id = ? AND cs.status = 'active'${branchFilter}) as total_students
      `, statsParams
    );
    
    const [todaySessions] = await db.query(
      `SELECT s.id, s.session_number, s.start_time, s.end_time, s.attendance_submitted, c.class_name, t.full_name as teacher_name, b.name as branch_name
       FROM sessions s
       JOIN classes c ON s.class_id = c.id
       JOIN branches b ON c.branch_id = b.id
       LEFT JOIN users t ON c.teacher_id = t.id
       WHERE c.cm_id = ? AND s.session_date = CURDATE()${branchFilter}
       ORDER BY s.start_time`, params
    );
    const [pendingAttendance] = await db.query(
      `SELECT s.id, s.session_number, DATE_FORMAT(s.session_date, '%Y-%m-%d') as session_date, c.class_name, t.full_name as teacher_name, b.name as branch_name
       FROM sessions s 
       JOIN classes c ON s.class_id = c.id 
       JOIN branches b ON c.branch_id = b.id
       LEFT JOIN users t ON c.teacher_id = t.id
       WHERE c.cm_id = ? AND s.attendance_submitted = 0 AND s.session_date <= CURDATE()${branchFilter}
       ORDER BY s.session_date DESC LIMIT 10`, params
    );

    res.json({ success: true, data: { classes, stats, todaySessions, pendingAttendance } });
  } catch (error) { next(error); }
};
