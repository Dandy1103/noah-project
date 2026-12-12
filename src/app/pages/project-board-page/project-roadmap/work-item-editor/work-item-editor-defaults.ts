export function newWorkItemDefaults(
  mode: "" | "member" | "tag",
  groupId: string,
  untaggedGroupId: string,
): { roadmapLaneId: string; assignees: string[]; tags: string[] } {
  if (mode === "member") {
    return {
      roadmapLaneId: "",
      assignees: groupId && groupId !== "未指派" ? [groupId] : [],
      tags: [],
    };
  }
  if (mode === "tag") {
    return {
      roadmapLaneId: "",
      assignees: [],
      tags: groupId === untaggedGroupId ? [] : [groupId],
    };
  }
  return {
    roadmapLaneId: groupId === "uncategorized" ? "" : groupId,
    assignees: [],
    tags: [],
  };
}
