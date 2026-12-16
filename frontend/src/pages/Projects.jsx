import { useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import {
  AlertTriangle, Archive, CalendarDays, Check, CheckCircle2, ChevronRight, Circle,
  Columns3, FolderKanban, Github, Grid2X2, LayoutList, ListFilter, Plus, Search,
  Sparkles, Trash2, X,
} from "lucide-react";
import { api, apiError } from "@/lib/api";
import { toast } from "sonner";

const STATUSES = ["Planning", "In progress", "On hold", "Completed", "Archived"];
const PRIORITIES = ["Low", "Medium", "High"];
const KANBAN = ["Backlog", "To Do", "In Progress", "In Review", "Completed"];

const dateLabel = (value) => value ? new Date(`${value}T12:00:00`).toLocaleDateString("en-ZA", { day: "2-digit", month: "short", year: "numeric" }) : "No deadline";
const todayISO = () => new Date().toISOString().slice(0, 10);

function statusClass(status) {
  if (status === "Completed") return "is-green";
  if (status === "On hold") return "is-orange";
  if (status === "Planning") return "is-blue";
  return "is-violet";
}

export default function Projects() {
  const reduceMotion = useReducedMotion();
  const [scope, setScope] = useState("personal");
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [view, setView] = useState("grid");
  const [statusFilter, setStatusFilter] = useState("All");
  const [priorityFilter, setPriorityFilter] = useState("All");
  const [categoryFilter, setCategoryFilter] = useState("All");
  const [query, setQuery] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [selected, setSelected] = useState(null);
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [intelligence, setIntelligence] = useState(null);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [draft, setDraft] = useState({
    name: "", description: "", category: "", icon: "", cover_image: "",
    start_date: "", deadline: "", priority: "Medium", status: "Planning",
    budget: "", github_url: "", documents: "", notes: "", members: "",
  });
  const [taskDraft, setTaskDraft] = useState({
    title: "", description: "", status: "To Do", priority: "Medium", due_date: "", notes: "",
  });
  const [milestoneDraft, setMilestoneDraft] = useState({ title: "", due_date: "" });

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      setProjects(await api.getUncached("/nexus/projects", { scope }));
      setIntelligence(await api.getUncached("/nexus/projects/intelligence"));
    } catch (requestError) {
      setError(apiError(requestError));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, [scope]);
  useEffect(() => {
    if (!selected) return;
    setSelected((current) => current ? projects.find((project) => project.id === current.id) || null : null);
  }, [projects]);

  const filtered = useMemo(() => projects.filter((project) => {
    if (statusFilter !== "All" && project.status !== statusFilter) return false;
    if (priorityFilter !== "All" && project.priority !== priorityFilter) return false;
    if (categoryFilter !== "All" && (project.category || "Other") !== categoryFilter) return false;
    if (query && !`${project.name} ${project.description || ""}`.toLowerCase().includes(query.toLowerCase())) return false;
    return true;
  }), [projects, statusFilter, priorityFilter, categoryFilter, query]);

  const categories = [...new Set(projects.map((project) => project.category || "Other"))];
  const today = todayISO();
  const weekStart = new Date();
  weekStart.setDate(weekStart.getDate() - weekStart.getDay());
  const weekTasks = projects.flatMap((project) => project.tasks || []).filter((task) =>
    task.completed && task.updated_at && task.updated_at.slice(0, 10) >= weekStart.toISOString().slice(0, 10));
  const active = projects.filter((project) => project.status === "In progress");
  const completed = projects.filter((project) => project.status === "Completed");
  const atRisk = projects.filter((project) => project.deadline &&
    project.deadline < today && project.status !== "Completed");
  const upcoming = projects.filter((project) => project.deadline &&
    project.deadline >= today).sort((a, b) => a.deadline.localeCompare(b.deadline));
  const averageProgress = projects.length
    ? Math.round(projects.reduce((sum, project) => sum + Number(project.progress || 0), 0) / projects.length)
    : 0;

  const openCreate = () => {
    setSelected(null);
    setDraft({ name:"",description:"",category:"",icon:"",cover_image:"",start_date:"",deadline:"",priority:"Medium",status:"Planning",budget:"",github_url:"",documents:"",notes:"",members:"" });
    setModalOpen(true);
  };

  const saveProject = async (event) => {
    event.preventDefault();
    if (!draft.name.trim()) return;
    const payload = {
      ...draft,
      name: draft.name.trim(),
      budget: draft.budget === "" ? null : Number(draft.budget),
      documents: draft.documents ? draft.documents.split("\n").map((value) => value.trim()).filter(Boolean) : [],
      members: draft.members ? draft.members.split(",").map((value) => value.trim()).filter(Boolean) : [],
      scope,
    };
    try {
      if (selected?.id) {
        await api.put(`/nexus/projects/${selected.id}`, payload);
        toast.success("Project updated");
      } else {
        await api.post("/nexus/projects", payload);
        toast.success("Project created");
      }
      setModalOpen(false);
      setSelected(null);
      await load();
    } catch (requestError) {
      toast.error(apiError(requestError));
    }
  };

  const editProject = (project) => {
    setDraft({
      name: project.name || "", description: project.description || "", category: project.category || "",
      icon: project.icon || "", cover_image: project.cover_image || "",
      start_date: project.start_date || "", deadline: project.deadline || "",
      priority: project.priority || "Medium", status: project.status || "Planning",
      budget: project.budget ?? "", github_url: project.github_url || "",
      documents: (project.documents || []).join("\n"), notes: project.notes || "",
      members: (project.members || []).join(", "),
    });
    setSelected(project);
    setModalOpen(true);
  };

  const archiveProject = async (project) => {
    try {
      await api.put(`/nexus/projects/${project.id}`, { ...project, status: "Archived", scope: project.scope || scope });
      toast.success("Project archived");
      await load();
      setSelected(null);
    } catch (requestError) { toast.error(apiError(requestError)); }
  };

  const deleteProject = async (project) => {
    if (!window.confirm(`Delete "${project.name}" and all of its tasks, milestones and activity?`)) return;
    try {
      await api.delete(`/nexus/projects/${project.id}`);
      toast.success("Project deleted");
      setSelected(null);
      await load();
    } catch (requestError) { toast.error(apiError(requestError)); }
  };

  const saveTask = async (event) => {
    event.preventEvent?.();
    event.preventDefault();
    if (!selected?.id || !taskDraft.title.trim()) return;
    try {
      await api.post(`/nexus/projects/${selected.id}/tasks`, { ...taskDraft, title: taskDraft.title.trim(), checklist: [] });
      toast.success("Task created");
      setTaskModalOpen(false);
      setTaskDraft({ title:"",description:"",status:"To Do",priority:"Medium",due_date:"",notes:"" });
      await load();
    } catch (requestError) { toast.error(apiError(requestError)); }
  };

  const saveMilestone = async (event) => {
    event.preventDefault();
    if (!selected?.id || !milestoneDraft.title.trim()) return;
    try {
      await api.post(`/nexus/projects/${selected.id}/milestones`, {
        title: milestoneDraft.title.trim(),
        due_date: milestoneDraft.due_date,
        completed: false,
      });
      setMilestoneDraft({ title: "", due_date: "" });
      toast.success("Milestone created");
      await load();
    } catch (requestError) { toast.error(apiError(requestError)); }
  };

  const toggleMilestone = async (milestone) => {
    if (!selected?.id) return;
    try {
      await api.put(`/nexus/projects/${selected.id}/milestones/${milestone.id}`, {
        ...milestone,
        completed: !milestone.completed,
      });
      await load();
    } catch (requestError) { toast.error(apiError(requestError)); }
  };

  const moveTask = async (project, task, status) => {
    if (task.status === status) return;
    try {
      await api.put(`/nexus/projects/${project.id}/tasks/${task.id}`, { ...task, status });
      await load();
    } catch (requestError) { toast.error(apiError(requestError)); }
  };

  const askIntelligence = (event) => {
    event.preventDefault();
    if (!question.trim() || !intelligence) return;
    const lower = question.toLowerCase();
    if (lower.includes("overdue")) {
      setAnswer(`${intelligence.facts.overdue_tasks.length} tasks are overdue. ${intelligence.facts.overdue_tasks.slice(0, 5).map((item) => `${item.task} (${item.project})`).join("; ") || "No overdue tasks were found."}`);
    } else if (lower.includes("attention") || lower.includes("next")) {
      setAnswer(intelligence.facts.at_risk.length
        ? `Projects with overdue deadlines: ${intelligence.facts.at_risk.map((item) => item.project).join(", ")}.`
        : "No project currently has a deadline recorded as overdue. Focus on tasks nearest their due date.");
    } else {
      setAnswer(intelligence.summary);
    }
  };

  const projectCard = (project, index) => (
    <motion.article
      key={project.id}
      initial={reduceMotion ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: Math.min(index * 0.055, 0.25) }}
      className="nexus-project-card"
      onClick={() => setSelected(project)}
    >
      <div className="nexus-project-cover">
        {project.cover_image ? <img src={project.cover_image} alt="" /> : <span>{project.icon || project.name.slice(0, 1).toUpperCase()}</span>}
        <button type="button" aria-label={`Actions for ${project.name}`} onClick={(event) => event.stopPropagation()}><span>•••</span></button>
      </div>
      <div className="nexus-project-card-copy">
        <div><h3>{project.name}</h3><p>{project.description || project.category || "Project workspace"}</p></div>
        <span className={`nexus-project-status ${statusClass(project.status)}`}><i />{project.status || "Planning"}</span>
        <div className="nexus-project-progress"><i style={{ width: `${Number(project.progress || 0)}%` }} /></div>
        <div className="nexus-project-card-foot">
          <span><CalendarDays size={12}/>{dateLabel(project.deadline)}</span>
          <span><Circle size={12}/>{project.tasks?.length || 0} tasks</span>
        </div>
      </div>
    </motion.article>
  );

  return (
    <motion.main initial={reduceMotion ? false : { opacity: 0 }} animate={{ opacity: 1 }} className="nexus-projects-page">
      <header className="nexus-projects-header">
        <div className="nexus-projects-heading-icon"><FolderKanban size={23}/></div>
        <div><h1>Projects</h1><p>Plan, track and complete your projects with AI assistance.</p></div>
        <button type="button" className="nexus-project-new" onClick={openCreate}><Plus size={16}/>New Project</button>
      </header>

      <section className="nexus-project-stats">
        {[
          ["Total Projects", projects.length, "+", "FolderKanban"],
          ["Active Projects", active.length, "In progress", "Check"],
          ["Completed", completed.length, "Finished", "Check"],
          ["Upcoming Milestones", upcoming.length, "Next 30 days", "Calendar"],
          ["At Risk", atRisk.length, atRisk.length ? "Needs attention" : "Clear", "Alert"],
        ].map(([label, value, detail, icon], index) => (
          <motion.div key={label} initial={reduceMotion ? false : { opacity:0,y:8 }} animate={{opacity:1,y:0}} transition={{delay:index*.05}} className={`nexus-project-stat nexus-stat-${index}`}>
            <span className="nexus-project-stat-icon">{icon === "Alert" ? <AlertTriangle size={20}/> : icon === "Calendar" ? <CalendarDays size={20}/> : icon === "Check" ? <CheckCircle2 size={20}/> : <FolderKanban size={20}/>}</span>
            <strong>{String(value).padStart(2,"0")}</strong><small>{label}</small><p>{detail}</p>
          </motion.div>
        ))}
      </section>

      <div className="nexus-projects-main-grid">
        <section className="nexus-project-workspace">
          <div className="nexus-project-section-head">
            <div><h2>My Projects</h2><span className="nexus-project-scope">{scope === "personal" ? "Personal" : "Company"}</span></div>
            <div className="nexus-project-view-tools">
              <button type="button" className={view==="grid"?"is-active":""} onClick={()=>setView("grid")} aria-label="Grid view"><Grid2X2 size={14}/></button>
              <button type="button" className={view==="list"?"is-active":""} onClick={()=>setView("list")} aria-label="List view"><LayoutList size={14}/></button>
              <button type="button" className={view==="timeline"?"is-active":""} onClick={()=>setView("timeline")} aria-label="Timeline view"><CalendarDays size={14}/></button>
              <button type="button" className={view==="kanban"?"is-active":""} onClick={()=>setView("kanban")} aria-label="Kanban board"><Columns3 size={14}/></button>
            </div>
          </div>
          <div className="nexus-project-filters">
            <div className="nexus-project-tabs">
              {["All","Active","Planning","On hold","Completed"].map((status)=><button type="button" key={status} className={statusFilter===status?"is-active":""} onClick={()=>setStatusFilter(status==="Active"?"In progress":status)}>{status}</button>)}
            </div>
            <label><Search size={13}/><input value={query} onChange={(event)=>setQuery(event.target.value)} placeholder="Search projects..." /></label>
            <select value={priorityFilter} onChange={(event)=>setPriorityFilter(event.target.value)} aria-label="Priority filter"><option>All</option>{PRIORITIES.map((item)=><option key={item}>{item}</option>)}</select>
            <select value={categoryFilter} onChange={(event)=>setCategoryFilter(event.target.value)} aria-label="Category filter"><option>All</option>{categories.map((item)=><option key={item}>{item}</option>)}</select>
            <button type="button" className="nexus-project-switch" onClick={()=>setScope((current)=>current==="personal"?"company":"personal")}>{scope==="personal"?"Company":"Personal"} scope</button>
          </div>

          {loading ? <div className="nexus-project-loading">Loading projects...</div> : error ? <div className="nexus-project-error" role="alert">{error}</div> : (
            <>
              {view==="grid"&&<div className="nexus-project-grid">{filtered.map(projectCard)}</div>}
              {view==="list"&&<div className="nexus-project-list-view">{filtered.map((project)=><button type="button" key={project.id} onClick={()=>setSelected(project)}><span className="nexus-list-icon">{project.icon||project.name.slice(0,1)}</span><span><strong>{project.name}</strong><small>{project.category||"Project"} · {project.status||"Planning"}</small></span><b>{Number(project.progress||0)}%</b><time>{dateLabel(project.deadline)}</time><ChevronRight size={14}/></button>)}</div>}
              {view==="timeline"&&<div className="nexus-project-timeline">{filtered.map((project)=><button type="button" key={project.id} onClick={()=>setSelected(project)}><span>{project.name}</span><div><i style={{width:`${Math.max(12,Number(project.progress||0))}%`}} /></div><time>{dateLabel(project.deadline)}</time></button>)}</div>}
              {view==="kanban"&&<div className="nexus-project-kanban">{KANBAN.map((column)=><section key={column} onDragOver={(event)=>event.preventDefault()} onDrop={(event)=>{const projectId=event.dataTransfer.getData("project-id");const taskId=event.dataTransfer.getData("task-id");const project=filtered.find((item)=>item.id===projectId);const task=project?.tasks?.find((item)=>item.id===taskId);if(project&&task)void moveTask(project,task,column);}}><h3>{column}<b>{filtered.reduce((count,project)=>count+(project.tasks||[]).filter((task)=>task.status===column).length,0)}</b></h3>{filtered.flatMap((project)=>(project.tasks||[]).filter((task)=>task.status===column).map((task)=><article key={task.id} draggable onDragStart={(event)=>{event.dataTransfer.setData("project-id",project.id);event.dataTransfer.setData("task-id",task.id);}} onClick={()=>setSelected(project)}><strong>{task.title}</strong><small>{project.name}</small><span className={task.priority==="High"?"is-high":""}>{task.priority}</span></article>))}</section>)}</div>}
              {!filtered.length&&!loading&&<div className="nexus-project-empty">No projects match these filters.</div>}
            </>
          )}
        </section>

        <aside className="nexus-project-timeline-panel">
          <div className="nexus-project-section-head"><div><h2>Project Timeline</h2></div><button type="button" onClick={()=>setView("timeline")}>View Full Timeline <ChevronRight size={12}/></button></div>
          <div className="nexus-project-timeline-calendar">
            {projects.slice(0,5).map((project,index)=><div className="nexus-project-timeline-row" key={project.id}><span>{project.name}</span><div><i style={{width:`${Math.max(10,Number(project.progress||0))}%`}} /></div></div>)}
            {!projects.length&&<p>No timeline data yet.</p>}
          </div>
        </aside>
      </div>

      <div className="nexus-project-bottom-grid">
        <section className="nexus-project-intelligence">
          <div className="nexus-project-intelligence-art"><Sparkles size={24}/></div>
          <div><span>AI · Project Manager</span><h2>Project Intelligence</h2><p>{intelligence?.summary || "Project analysis will appear when project data is available."}</p></div>
          <button type="button" onClick={()=>setAnswer(intelligence?.summary||"No project intelligence is available.")}>View Details <ChevronRight size={13}/></button>
        </section>
        <section className="nexus-project-insights">
          <h2><span><Archive size={16}/></span>Project Insights</h2>
          <div><strong>{averageProgress}%</strong><small>Overall progress</small></div>
          <div><strong>{intelligence?.facts?.overdue_tasks?.length || 0}</strong><small>Overdue tasks</small></div>
          <div><strong>{weekTasks.length}</strong><small>Completed this week</small></div>
          <form onSubmit={askIntelligence}><input value={question} onChange={(event)=>setQuestion(event.target.value)} placeholder="Ask about projects..." /><button type="submit"><Sparkles size={13}/></button></form>
          {answer&&<p className="nexus-project-ai-answer">{answer}</p>}
        </section>
        <section className="nexus-project-quick-actions">
          <h2><span><Sparkles size={16}/></span>Quick Actions</h2>
          <button type="button" onClick={openCreate}><Plus size={14}/>Create New Project</button>
          <button type="button" onClick={()=>setView("timeline")}><CalendarDays size={14}/>View Timeline</button>
          <button type="button" onClick={()=>setView("kanban")}><Columns3 size={14}/>Manage Tasks</button>
        </section>
      </div>

      <AnimatePresence>
        {modalOpen&&<motion.div className="nexus-project-modal-backdrop" initial={{opacity:0}} animate={{opacity:1}} exit={{opacity:0}} onMouseDown={(event)=>event.target===event.currentTarget&&setModalOpen(false)}>
          <motion.form initial={reduceMotion?false:{opacity:0,y:16,scale:.98}} animate={{opacity:1,y:0,scale:1}} exit={{opacity:0,y:8}} className="nexus-project-modal" onSubmit={saveProject}>
            <header><div><span>{selected?.id?"Project settings":"New project"}</span><h2>{selected?.id?"Edit Project":"Create a Project"}</h2></div><button type="button" onClick={()=>setModalOpen(false)} aria-label="Close"><X size={18}/></button></header>
            <div className="nexus-project-modal-grid">
              <label className="nexus-project-span-two">Project name<input required value={draft.name} onChange={(e)=>setDraft({...draft,name:e.target.value})}/></label>
              <label className="nexus-project-span-two">Description<textarea rows={3} value={draft.description} onChange={(e)=>setDraft({...draft,description:e.target.value})}/></label>
              <label>Category<input value={draft.category} onChange={(e)=>setDraft({...draft,category:e.target.value})}/></label>
              <label>Icon<input value={draft.icon} onChange={(e)=>setDraft({...draft,icon:e.target.value})} placeholder="Letter or emoji"/></label>
              <label>Cover image URL<input value={draft.cover_image} onChange={(e)=>setDraft({...draft,cover_image:e.target.value})}/></label>
              <label>GitHub URL<input value={draft.github_url} onChange={(e)=>setDraft({...draft,github_url:e.target.value})}/></label>
              <label>Start date<input type="date" value={draft.start_date} onChange={(e)=>setDraft({...draft,start_date:e.target.value})}/></label>
              <label>Deadline<input type="date" value={draft.deadline} onChange={(e)=>setDraft({...draft,deadline:e.target.value})}/></label>
              <label>Priority<select value={draft.priority} onChange={(e)=>setDraft({...draft,priority:e.target.value})}>{PRIORITIES.map((item)=><option key={item}>{item}</option>)}</select></label>
              <label>Status<select value={draft.status} onChange={(e)=>setDraft({...draft,status:e.target.value})}>{STATUSES.map((item)=><option key={item}>{item}</option>)}</select></label>
              <label>Budget (ZAR)<input type="number" min="0" step="0.01" value={draft.budget} onChange={(e)=>setDraft({...draft,budget:e.target.value})}/></label>
              <label>Assigned members<input value={draft.members} onChange={(e)=>setDraft({...draft,members:e.target.value})} placeholder="Names separated by commas"/></label>
              <label className="nexus-project-span-two">Related documents<textarea rows={2} value={draft.documents} onChange={(e)=>setDraft({...draft,documents:e.target.value})} placeholder="One URL per line"/></label>
              <label className="nexus-project-span-two">Notes<textarea rows={3} value={draft.notes} onChange={(e)=>setDraft({...draft,notes:e.target.value})}/></label>
            </div>
            {selected?.id&&<div className="nexus-project-modal-actions"><button type="button" onClick={()=>archiveProject(selected)}><Archive size={14}/>Archive</button><button type="button" className="is-danger" onClick={()=>deleteProject(selected)}><Trash2 size={14}/>Delete</button></div>}
            <footer><button type="button" onClick={()=>setModalOpen(false)}>Cancel</button><button type="submit" className="is-primary"><Check size={14}/>{selected?.id?"Save Changes":"Create Project"}</button></footer>
          </motion.form>
        </motion.div>}

        {selected&&!modalOpen&&<motion.aside className="nexus-project-detail-drawer" initial={reduceMotion?false:{x:30,opacity:0}} animate={{x:0,opacity:1}} exit={{x:30,opacity:0}}>
          <header><div><span>{selected.category||selected.scope||"Project"}</span><h2>{selected.name}</h2></div><button type="button" onClick={()=>setSelected(null)} aria-label="Close project"><X size={18}/></button></header>
          <div className="nexus-project-detail-progress"><div><span>Progress</span><strong>{Number(selected.progress||0)}%</strong></div><i><b style={{width:`${Number(selected.progress||0)}%`}}/></i></div>
          <div className="nexus-project-detail-meta"><span><CalendarDays size={14}/>Deadline <strong>{dateLabel(selected.deadline)}</strong></span><span><AlertTriangle size={14}/>Priority <strong>{selected.priority||"Not set"}</strong></span>{selected.github_url&&<a href={selected.github_url} target="_blank" rel="noreferrer"><Github size={14}/>GitHub repository</a>}</div>
          {selected.description&&<p className="nexus-project-description">{selected.description}</p>}
          <div className="nexus-project-detail-section"><header><h3>Tasks</h3><button type="button" onClick={()=>setTaskModalOpen(true)}><Plus size={13}/>Add task</button></header><div>{(selected.tasks||[]).map((task)=><button type="button" key={task.id} className="nexus-project-task" onClick={()=>moveTask(selected,task,task.status==="Completed"?"To Do":"Completed")}><span>{task.status==="Completed"?<CheckCircle2 size={16}/>:<Circle size={16}/>}</span><strong className={task.status==="Completed"?"is-complete":""}>{task.title}</strong><small>{task.due_date?dateLabel(task.due_date):task.status}</small></button>)}</div></div>
          <div className="nexus-project-detail-section"><header><h3>Milestones</h3></header>{(selected.milestones||[]).map((milestone)=><button type="button" className="nexus-project-milestone" key={milestone.id} onClick={()=>toggleMilestone(milestone)}><CheckCircle2 size={14} className={milestone.completed?"text-emerald-300":"text-slate-600"} /><span className={milestone.completed?"line-through text-slate-500":""}>{milestone.title}</span><small>{dateLabel(milestone.due_date)}</small></button>)}
            <form className="nexus-project-milestone-form" onSubmit={saveMilestone}><input value={milestoneDraft.title} onChange={(event)=>setMilestoneDraft({...milestoneDraft,title:event.target.value})} placeholder="Milestone title" aria-label="Milestone title"/><input type="date" value={milestoneDraft.due_date} onChange={(event)=>setMilestoneDraft({...milestoneDraft,due_date:event.target.value})} aria-label="Milestone deadline"/><button type="submit"><Plus size={13}/></button></form>
          </div>
          <div className="nexus-project-detail-section"><header><h3>Activity</h3></header>{(selected.activity||[]).slice(0,8).map((activity)=><div className="nexus-project-activity" key={activity.id}><i/><span>{activity.message}</span><small>{activity.created_at?.slice(0,10)}</small></div>)}</div>
          <button type="button" className="nexus-project-edit-button" onClick={()=>editProject(selected)}>Edit project settings</button>
        </motion.aside>}

        {taskModalOpen&&<motion.div className="nexus-project-task-backdrop" initial={{opacity:0}} animate={{opacity:1}} onMouseDown={(event)=>event.target===event.currentTarget&&setTaskModalOpen(false)}><motion.form initial={reduceMotion?false:{y:12,opacity:0}} animate={{y:0,opacity:1}} className="nexus-project-task-modal" onSubmit={saveTask}><header><h2>Add Task</h2><button type="button" onClick={()=>setTaskModalOpen(false)}><X size={16}/></button></header><label>Title<input required value={taskDraft.title} onChange={(e)=>setTaskDraft({...taskDraft,title:e.target.value})}/></label><label>Description<textarea rows={3} value={taskDraft.description} onChange={(e)=>setTaskDraft({...taskDraft,description:e.target.value})}/></label><div><label>Status<select value={taskDraft.status} onChange={(e)=>setTaskDraft({...taskDraft,status:e.target.value})}>{KANBAN.map((item)=><option key={item}>{item}</option>)}</select></label><label>Priority<select value={taskDraft.priority} onChange={(e)=>setTaskDraft({...taskDraft,priority:e.target.value})}>{PRIORITIES.map((item)=><option key={item}>{item}</option>)}</select></label><label>Due date<input type="date" value={taskDraft.due_date} onChange={(e)=>setTaskDraft({...taskDraft,due_date:e.target.value})}/></label></div><footer><button type="button" onClick={()=>setTaskModalOpen(false)}>Cancel</button><button type="submit">Create task</button></footer></motion.form></motion.div>}
      </AnimatePresence>
    </motion.main>
  );
}
