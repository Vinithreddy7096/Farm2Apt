import { reload, useResource } from "../farmer/store";
import { tasksPath, type Tasks } from "./api";

/** Today's driver tasks, shared by every driver page and refreshed after each action. */
export function useTasks() {
  return useResource<Tasks>(tasksPath);
}

export function refreshTasks() {
  return reload(tasksPath);
}
