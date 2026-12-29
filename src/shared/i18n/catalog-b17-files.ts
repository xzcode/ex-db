const pairs: Record<string, readonly [string, string]> = {
  '重新读取字段': ['Reload fields', '重新讀取欄位'],
  '字段信息不完整，请重新读取后再执行。': ['Field information is incomplete. Reload it before continuing.', '欄位資訊不完整，請重新讀取後再執行。'],
  '按名称映射': ['Map by name', '依名稱對應'],
  '按顺序映射': ['Map by position', '依順序對應'],
  '清除映射': ['Clear mappings', '清除對應'],
  '已映射 {0} / {1} 个字段': ['Mapped {0} of {1} fields', '已對應 {0} / {1} 個欄位'],
  '多个源字段不能写入同一个目标字段。': ['Multiple source fields cannot write to the same target field.', '多個來源欄位不能寫入同一個目標欄位。'],
  '请至少映射一个目标字段。': ['Map at least one target field.', '請至少對應一個目標欄位。'],
  '预览仅显示文件样本；执行时处理完整文件。': ['The preview shows a file sample; execution processes the entire file.', '預覽僅顯示檔案樣本，執行時會處理完整檔案。'],
  '导出范围': ['Export scope', '匯出範圍'],
  '全部匹配记录': ['All matching records', '所有符合條件的記錄'],
  '导入设置': ['Import settings', '匯入設定'],
  '导出设置': ['Export settings', '匯出設定'],
  '关闭窗口': ['Close window', '關閉視窗'],
  '字段未就绪': ['Fields not ready', '欄位尚未就緒'],
}

export const b17FilesEnglish = Object.fromEntries(Object.entries(pairs).map(([key, value]) => [key, value[0]]))
export const b17FilesTraditional = Object.fromEntries(Object.entries(pairs).map(([key, value]) => [key, value[1]]))
