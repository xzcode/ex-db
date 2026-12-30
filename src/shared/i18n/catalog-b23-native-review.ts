const pairs:Record<string,readonly [string,string]>={
 "原生结构审阅": [
  "Native structure review",
  "原生結構審閱"
 ],
 "元数据审阅，不执行结构修改。": [
  "Metadata review only; no structural changes.",
  "中繼資料審閱，不執行結構修改。"
 ],
 "原生目录": [
  "Native catalog",
  "原生目錄"
 ],
 "基础摘要": [
  "Basic summary",
  "基礎摘要"
 ],
 "未提供": [
  "Unavailable",
  "未提供"
 ],
 "索引所有者": [
  "Index owner",
  "索引擁有者"
 ],
 "索引名称": [
  "Index name",
  "索引名稱"
 ],
 "索引类型": [
  "Index type",
  "索引類型"
 ],
 "唯一": [
  "Unique",
  "唯一"
 ],
 "索引状态": [
  "Index status",
  "索引狀態"
 ],
 "可用状态": [
  "Ready state",
  "可用狀態"
 ],
 "索引定义": [
  "Index definition",
  "索引定義"
 ],
 "约束": [
  "Constraints",
  "約束"
 ],
 "约束名称": [
  "Constraint name",
  "約束名稱"
 ],
 "约束类型": [
  "Constraint type",
  "約束類型"
 ],
 "约束状态": [
  "Constraint status",
  "約束狀態"
 ],
 "验证状态": [
  "Validation status",
  "驗證狀態"
 ],
 "可延迟": [
  "Deferrable",
  "可延遲"
 ],
 "初始延迟": [
  "Initially deferred",
  "初始延遲"
 ],
 "约束定义": [
  "Constraint definition",
  "約束定義"
 ],
 "可见性": [
  "Visibility",
  "可見性"
 ],
 "字段位置": [
  "Column ordinal",
  "欄位位置"
 ],
 "包含列": [
  "Included column",
  "包含欄位"
 ],
 "降序": [
  "Descending",
  "遞減"
 ],
 "筛选定义": [
  "Filter definition",
  "篩選定義"
 ],
 "引用所有者": [
  "Referenced owner",
  "參照擁有者"
 ],
 "引用对象": [
  "Referenced object",
  "參照物件"
 ],
 "引用字段": [
  "Referenced column",
  "參照欄位"
 ],
 "引用约束": [
  "Referenced constraint",
  "參照約束"
 ],
 "删除规则": [
  "Delete rule",
  "刪除規則"
 ],
 "更新规则": [
  "Update rule",
  "更新規則"
 ],
 "标识字段": [
  "Identity column",
  "識別欄位"
 ],
 "生成字段": [
  "Generated column",
  "產生欄位"
 ],
 "自动生成字段属性未完整核实，未知值不显示为否。": [
  "Generated-column attributes could not be fully verified; unknown is not false.",
  "自動產生欄位屬性未完整核實，未知值不顯示為否。"
 ],
 "基础原生目录摘要，不代表完整索引属性。": [
  "Basic native catalog summary, not complete index attributes.",
  "基礎原生目錄摘要，不代表完整索引屬性。"
 ],
 "当前引擎尚未验收详细约束目录；请使用原生 SQL 核对。": [
  "Detailed constraints have not been validated for this engine; review using native SQL.",
  "目前引擎尚未驗收詳細約束目錄；請使用原生 SQL 核對。"
 ],
 "Oracle 索引列为目录中的原始字段；表达式、分区与其他属性需进一步核对。": [
  "Oracle index columns are catalog values; expressions, partitions and other attributes need separate review.",
  "Oracle 索引欄位為目錄原始值；運算式、分割區及其他屬性需另外核對。"
 ],
 "Oracle CHECK 条件来自 SEARCH_CONDITION_VC，可能截断；不可见的引用对象保持空白。": [
  "Oracle CHECK conditions from SEARCH_CONDITION_VC may be truncated; invisible references remain blank.",
  "Oracle CHECK 條件來自 SEARCH_CONDITION_VC，可能截斷；不可見的參照物件保持空白。"
 ],
 "SQL Server 字段位置为原生 key_ordinal；0 不表示普通键列。": [
  "SQL Server column ordinal is native key_ordinal; 0 does not indicate a regular key column.",
  "SQL Server 欄位位置為原生 key_ordinal；0 不表示一般鍵欄位。"
 ],
 "SQL Server 约束状态仅显示目录实际提供的禁用与信任属性。": [
  "SQL Server constraint status shows only the disabled/trust attributes supplied by its catalog.",
  "SQL Server 約束狀態僅顯示目錄提供的停用與信任屬性。"
 ],
 "METADATA_INCOMPLETE: 原生结构审阅结果不完整": [
  "METADATA_INCOMPLETE: Native structure review is incomplete",
  "METADATA_INCOMPLETE: 原生結構審閱結果不完整"
 ],
 "当前账户无法读取视图定义；请使用原生目录核对，不生成替代建表脚本。": [
  "View definition unavailable to the current account; review the native catalog. No substitute CREATE TABLE script is generated.",
  "目前帳戶無法讀取檢視表定義；請使用原生目錄核對，不產生替代建表指令稿。"
 ],
 "搜索本页元数据": [
  "Find metadata on this page",
  "搜尋本頁中繼資料"
 ],
 "正在加载原生结构目录": [
  "Loading native structure catalog",
  "正在載入原生結構目錄"
 ],
 "当前引擎未提供此详细目录。": [
  "This detailed catalog is unavailable for the current engine.",
  "目前引擎未提供此詳細目錄。"
 ],
 "未知或不适用": [
  "Unknown or not applicable",
  "未知或不適用"
 ],
 "没有匹配的元数据": [
  "No matching metadata",
  "沒有符合的中繼資料"
 ],
 "目录未返回可见记录。": [
  "No visible rows returned by the catalog.",
  "目錄未回傳可見記錄。"
 ],
 "元数据详情": [
  "Metadata details",
  "中繼資料詳細資料"
 ],
 "导出为元数据 JSON，不是可执行的建表脚本。": [
  "Export is metadata JSON, not an executable CREATE TABLE script.",
  "匯出為中繼資料 JSON，不是可執行的建表指令稿。"
 ],
 "复制审阅 JSON": [
  "Copy review JSON",
  "複製審閱 JSON"
 ],
 "导出审阅 JSON": [
  "Export review JSON",
  "匯出審閱 JSON"
 ]
}
export const nativeReviewEnglish=Object.fromEntries(Object.entries(pairs).map(([key,value])=>[key,value[0]]))
export const nativeReviewTraditional=Object.fromEntries(Object.entries(pairs).map(([key,value])=>[key,value[1]]))
