
/**
 * 数据库表名映射
 *
 * CORE-01 清理：原文件中的 9 个手工类型接口（UserTable/PostTable/CommentTable 等）
 * 是无人引用的僵尸副本（BASE-04 盘点结论 #），已删除；唯一领域定义见 src/domain/。
 * 本文件仅保留 Tables 枚举——17 处 Repository 调用方的 localStorage 键名真源。
 */

export enum Tables {
  USERS = 'users',
  POSTS = 'posts',
  CATEGORIES = 'categories',
  TAGS = 'tags',
  SETTINGS = 'settings',
  ACTIVITY_LOGS = 'activity_logs',
  NOTIFICATIONS = 'notifications',
  MESSAGES = 'messages'
}
