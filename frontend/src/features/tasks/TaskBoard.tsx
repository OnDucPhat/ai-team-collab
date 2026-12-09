import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/Button'
import {
  createTask,
  deleteTask,
  listTasks,
  updateTask,
  type TaskInput,
  type TaskItem,
} from './tasksApi'

const columns = [
  { id: 'todo', label: 'To do' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'done', label: 'Done' },
] as const

type TaskBoardProps = {
  workspaceId: string
  channelId: string
  revision?: number
}

export function TaskBoard({
  workspaceId,
  channelId,
  revision = 0,
}: TaskBoardProps) {
  const [tasks, setTasks] = useState<TaskItem[]>([])
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState('')
  const [editingDescription, setEditingDescription] = useState('')
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(
    null,
  )
  const deleteTrigger = useRef<HTMLButtonElement>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    void listTasks(workspaceId, channelId, controller.signal)
      .then((items) => {
        if (!controller.signal.aborted) setTasks(items)
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setError(
            reason instanceof Error ? reason.message : 'Could not load tasks.',
          )
      })
    return () => controller.abort()
  }, [workspaceId, channelId, revision])

  async function saveTask(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!title.trim() || busy) return
    setBusy(true)
    setError('')
    const input: TaskInput = {
      title: title.trim(),
      description: description.trim() || null,
      status: 'todo',
      assignee_id: null,
    }
    try {
      const task = await createTask(workspaceId, channelId, input)
      setTasks((current) => [...current, task])
      setTitle('')
      setDescription('')
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Could not create task.',
      )
    } finally {
      setBusy(false)
    }
  }

  async function moveTask(task: TaskItem, status: TaskItem['status']) {
    if (task.status === status) return
    const previous = task.status
    setTasks((current) =>
      current.map((item) => (item.id === task.id ? { ...item, status } : item)),
    )
    try {
      const saved = await updateTask(workspaceId, channelId, task.id, {
        status,
      })
      setTasks((current) =>
        current.map((item) => (item.id === task.id ? saved : item)),
      )
      setError('')
    } catch (reason) {
      setTasks((current) =>
        current.map((item) =>
          item.id === task.id ? { ...item, status: previous } : item,
        ),
      )
      setError(
        reason instanceof Error ? reason.message : 'Could not move task.',
      )
    }
  }

  async function removeTask(task: TaskItem) {
    setConfirmingDeleteId(null)
    try {
      await deleteTask(workspaceId, channelId, task.id)
      setTasks((current) => current.filter((item) => item.id !== task.id))
      setError('')
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Could not delete task.',
      )
    }
  }

  async function saveEdit(task: TaskItem) {
    try {
      const saved = await updateTask(workspaceId, channelId, task.id, {
        title: editingTitle.trim(),
        description: editingDescription.trim() || null,
      })
      setTasks((current) =>
        current.map((item) => (item.id === task.id ? saved : item)),
      )
      setEditingId(null)
      setError('')
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Could not update task.',
      )
    }
  }

  return (
    <section
      aria-label="Channel tasks"
      className="@container my-8 rounded-2xl border border-line p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-xl font-bold">Tasks</h2>
        <form
          onSubmit={(event) => void saveTask(event)}
          className="flex min-w-0 flex-[1_1_30rem] flex-wrap gap-2"
        >
          <label className="sr-only" htmlFor="new-task-title">
            Task title
          </label>
          <input
            id="new-task-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="Add a task"
            maxLength={200}
            className="min-h-11 min-w-0 flex-1 basis-44 rounded-lg border border-line bg-paper px-3"
          />
          <label className="sr-only" htmlFor="new-task-description">
            Task description
          </label>
          <input
            id="new-task-description"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Description (optional)"
            maxLength={5000}
            className="min-h-11 min-w-0 flex-1 basis-44 rounded-lg border border-line bg-paper px-3"
          />
          <Button
            type="submit"
            variant="primary"
            disabled={busy || !title.trim()}
            className="min-h-11 min-w-0 px-5"
          >
            Add task
          </Button>
        </form>
      </div>
      {error && (
        <p aria-live="polite" className="mt-3 text-sm text-accent-text">
          {error}
        </p>
      )}
      <div className="mt-5 grid grid-cols-1 gap-4 @min-[34rem]:grid-cols-3">
        {columns.map((column) => (
          <div
            key={column.id}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault()
              const task = tasks.find(
                (item) => item.id === event.dataTransfer.getData('text/plain'),
              )
              if (task) void moveTask(task, column.id)
            }}
            className="min-h-32 rounded-xl bg-nav/10 p-3"
          >
            <h3 className="mb-3 font-semibold">
              {column.label}{' '}
              <span className="font-normal">
                {tasks.filter((task) => task.status === column.id).length}
              </span>
            </h3>
            <div className="space-y-2">
              {tasks
                .filter((task) => task.status === column.id)
                .map((task) => (
                  <article
                    key={task.id}
                    aria-label={task.title}
                    draggable
                    onDragStart={(event) =>
                      event.dataTransfer.setData('text/plain', task.id)
                    }
                    className="rounded-lg border border-line bg-paper p-3"
                  >
                    {editingId === task.id ? (
                      <div className="space-y-2">
                        <label
                          className="sr-only"
                          htmlFor={`edit-title-${task.id}`}
                        >
                          Edit {task.title}
                        </label>
                        <input
                          id={`edit-title-${task.id}`}
                          value={editingTitle}
                          onChange={(event) =>
                            setEditingTitle(event.target.value)
                          }
                          maxLength={200}
                          className="min-h-10 w-full rounded border border-line bg-paper px-2"
                        />
                        <label
                          className="sr-only"
                          htmlFor={`edit-description-${task.id}`}
                        >
                          Description for {task.title}
                        </label>
                        <input
                          id={`edit-description-${task.id}`}
                          value={editingDescription}
                          onChange={(event) =>
                            setEditingDescription(event.target.value)
                          }
                          maxLength={5000}
                          className="min-h-10 w-full rounded border border-line bg-paper px-2"
                        />
                        <button
                          type="button"
                          disabled={!editingTitle.trim()}
                          onClick={() => void saveEdit(task)}
                          className="min-h-10 px-2 text-sm font-semibold text-accent-text disabled:opacity-50"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="min-h-10 px-2 text-sm text-muted"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <>
                        <h4 className="font-medium break-words">
                          {task.title}
                        </h4>
                        {task.description && (
                          <p className="mt-1 text-sm break-words text-muted">
                            {task.description}
                          </p>
                        )}
                      </>
                    )}
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <label
                        className="sr-only"
                        htmlFor={`task-status-${task.id}`}
                      >
                        Move {task.title}
                      </label>
                      <select
                        id={`task-status-${task.id}`}
                        aria-label={`Move ${task.title}`}
                        value={task.status}
                        onChange={(event) =>
                          void moveTask(
                            task,
                            event.target.value as TaskItem['status'],
                          )
                        }
                        className="min-h-11 max-w-full rounded-md border border-line bg-paper px-2 text-sm"
                      >
                        {columns.map((option) => (
                          <option key={option.id} value={option.id}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                      <div className="flex flex-wrap gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(task.id)
                            setEditingTitle(task.title)
                            setEditingDescription(task.description ?? '')
                          }}
                          className="min-h-11 px-2 text-sm text-muted underline"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          ref={
                            confirmingDeleteId === task.id
                              ? deleteTrigger
                              : undefined
                          }
                          aria-expanded={confirmingDeleteId === task.id}
                          aria-controls={`delete-task-${task.id}`}
                          onClick={() =>
                            setConfirmingDeleteId((current) =>
                              current === task.id ? null : task.id,
                            )
                          }
                          className="min-h-11 px-2 text-sm text-muted underline"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                    {confirmingDeleteId === task.id && (
                      <div
                        id={`delete-task-${task.id}`}
                        className="mt-2 flex flex-wrap items-center gap-2 text-sm"
                      >
                        <p>Delete this task?</p>
                        <button
                          type="button"
                          onClick={() => void removeTask(task)}
                          className="min-h-10 px-2 font-semibold text-accent-text underline"
                        >
                          Confirm delete
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            deleteTrigger.current?.focus()
                            setConfirmingDeleteId(null)
                          }}
                          className="min-h-10 px-2 text-muted underline"
                        >
                          Keep task
                        </button>
                      </div>
                    )}
                  </article>
                ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
