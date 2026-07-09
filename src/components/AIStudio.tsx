import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Sparkles,
  Image as ImageIcon,
  Clapperboard,
  KeyRound,
  Link as LinkIcon,
  Clock3,
  LoaderCircle,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Download,
  Save,
  Trash2,
  ChevronDown,
  ChevronRight,
  Upload,
  X,
  Film,
  Package,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

import {
  DEFAULT_MODEL_CONFIG,
  DEFAULT_PAYLOAD,
  TASK_STATUS_TEXT,
  type GeneratePayload,
  type GenerateTask,
  type ModelConfig,
} from '../ai/types';
import { pollTaskUntilDone, submitGenerateTask } from '../ai/client';
import { useModelPresets } from '../ai/presets';
import { addToLibrary } from '../utils/assetLibrary';

const isVideoUrl = (url: string) => /\.(mp4|webm|mov)(\?|$)/i.test(url);

const updateTask = (tasks: GenerateTask[], id: string, patch: Partial<GenerateTask>) =>
  tasks.map((t) => (t.id === id ? { ...t, ...patch } : t));

// 将文件转为 base64 data URL
const fileToDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });

export const AIStudio: React.FC = () => {
  const [modelConfig, setModelConfig] = useState<ModelConfig>(DEFAULT_MODEL_CONFIG);
  const [payload, setPayload] = useState<GeneratePayload>(DEFAULT_PAYLOAD);
  const [tasks, setTasks] = useState<GenerateTask[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [showSaveDialog, setShowSaveDialog] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [configExpanded, setConfigExpanded] = useState(false);
  // 图生图 / 首尾帧参考图
  const [refImages, setRefImages] = useState<string[]>([]);
  const [firstFrame, setFirstFrame] = useState('');
  const [lastFrame, setLastFrame] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const firstFrameRef = useRef<HTMLInputElement>(null);
  const lastFrameRef = useRef<HTMLInputElement>(null);

  const { allPresets, activePresetId, switchPreset, saveAsPreset, deletePreset } =
    useModelPresets(setModelConfig);

  const latestTask = tasks[0] ?? null;

  const stats = useMemo(() => {
    const total = tasks.length;
    const ok = tasks.filter((t) => t.status === 'succeeded').length;
    const fail = tasks.filter((t) => t.status === 'failed').length;
    return { total, ok, fail };
  }, [tasks]);

  const validateConfig = () => {
    if (!modelConfig.baseUrl.trim()) return '请填写 Base URL';
    if (!modelConfig.model.trim()) return '请填写模型名称';
    if (!payload.prompt.trim() && refImages.length === 0 && !firstFrame) return '请填写创意描述或上传参考图';
    return '';
  };

  const handleFileUpload = async (files: FileList | null, target: 'ref' | 'first' | 'last') => {
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      if (!file.type.startsWith('image/')) continue;
      const dataUrl = await fileToDataUrl(file);
      if (target === 'ref'){
        setRefImages((prev) => [...prev, dataUrl]);
      } else if (target === 'first') {
        setFirstFrame(dataUrl);
      } else {
        setLastFrame(dataUrl);
      }
    }
  };

  // 智能判断当前应导入到哪个目标
  const getDropTarget = (): 'ref' | 'first' | 'last' => {
    if (payload.kind === 'video') {
      if (payload.videoMode === 'image2video') return 'first';
      if (payload.videoMode === 'keyframes') return firstFrame ? 'last' : 'first';
    }
    return 'ref';
  };

  // 拖拽状态
  const [isDragging, setIsDragging] = useState(false);

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const files = e.dataTransfer.files;
    if (files.length > 0) {
      await handleFileUpload(files, getDropTarget());
      return;
    }
    // 如果拖入的是URL图片
    const url = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
    if (url && (url.startsWith('http://') || url.startsWith('https://'))) {
      const target = getDropTarget();
      if (target === 'ref') setRefImages((prev) => [...prev, url]);
      else if (target === 'first') setFirstFrame(url);
      else setLastFrame(url);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  // 粘贴支持
  useEffect(() => {
    const handlePaste = async (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const target = getDropTarget();
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          e.preventDefault();
          const file = item.getAsFile();
          if (file) {
            const dataUrl = await fileToDataUrl(file);
            if (target === 'ref') setRefImages((prev) => [...prev, dataUrl]);
            else if (target === 'first') setFirstFrame(dataUrl);
            else setLastFrame(dataUrl);
          }
        }
      }
    };
    document.addEventListener('paste', handlePaste);
    return () => document.removeEventListener('paste', handlePaste);
  }, [payload.kind, payload.videoMode, payload.imageMode, firstFrame]);

  const onGenerate = async () => {
    const error = validateConfig();
    if (error) { alert(error); return; }

    // 根据模式只传递相关的图片数据，避免混入不相关内容
    let finalRefImages: string[] = [];
    let finalFirstFrame: string | undefined;
    let finalLastFrame: string | undefined;

    if (payload.kind === 'video') {
      if (payload.videoMode === 'image2video') {
        finalFirstFrame = firstFrame || undefined;
      } else if (payload.videoMode === 'keyframes') {
        finalFirstFrame = firstFrame || undefined;
        finalLastFrame = lastFrame || undefined;
      }
      // text2video: 不传任何图片
    } else {
      if (payload.imageMode === 'image2image') {
        finalRefImages = [...refImages];
      }
      // text2image: 不传参考图
    }

    const finalPayload: GeneratePayload = {
      ...payload,
      referenceImages: finalRefImages,
      firstFrame: finalFirstFrame,
      lastFrame: finalLastFrame,
    };

    console.log('[AI-Generate] start, config:', modelConfig.baseUrl, modelConfig.model);
    console.log('[AI-Generate] payload:', finalPayload);
    setIsGenerating(true);

    // 先创建一个 running 状态的占位任务，让动效立即展示
    const placeholderId = `task_${Date.now()}`;
    const placeholderTask: GenerateTask = {
      id: placeholderId,
      kind: finalPayload.kind,
      imageMode: finalPayload.imageMode,
      videoMode: finalPayload.videoMode,
      prompt: finalPayload.prompt,
      model: modelConfig.model,
      createdAt: Date.now(),
      status: 'running',
      progress: 0,
      resultUrls: [],
    };
    setTasks((prev) => [placeholderTask, ...prev]);

    try {
      const first = await submitGenerateTask(modelConfig, finalPayload);
      // 用真实 taskId 更新占位任务
      const realId = first.taskId || placeholderId;
      setTasks((prev) =>
        updateTask(prev, placeholderId, {
          id: realId,
          status: first.status,
          progress: first.progress,
          resultUrls: first.urls,
          errorMessage: first.errorMessage,
          rawLastResponse: first.raw,
        })
      );

      if ((first.status === 'running' || first.status === 'queued') && first.taskId) {
        const finalResult = await pollTaskUntilDone(modelConfig, first.taskId, (tick) => {
          setTasks((prev) =>
            updateTask(prev, realId, {
              status: tick.status, progress: tick.progress,
              resultUrls: tick.urls, errorMessage: tick.errorMessage, rawLastResponse: tick.raw,
            })
          );
        });
        setTasks((prev) =>
          updateTask(prev, realId, {
            status: finalResult.status, progress: finalResult.progress,
            resultUrls: finalResult.urls, errorMessage: finalResult.errorMessage, rawLastResponse: finalResult.raw,
          })
        );
      }
    } catch (e: any) {
      console.error('[AI-Error] generate failed:', e);
      setTasks((prev) =>
        updateTask(prev, placeholderId, {
          status: 'failed',
          progress: 100,
          errorMessage: e?.message || '请求失败',
        })
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const saveToLibrary = (url: string, kind: 'image' | 'video', prompt: string) => {
    addToLibrary({ url, type: kind, prompt, thumbnail: kind === 'image' ? url : undefined });
    alert('已存入素材仓库');
  };

  return (
    <div className="flex-1 flex overflow-hidden">
      {/* 左侧：参数面板 */}
      <aside
        className={`w-[340px] shrink-0 border-r border-[var(--border-soft)] bg-[var(--bg-elev)]/60 backdrop-blur-md flex flex-col overflow-hidden relative ${isDragging ? 'ring-2 ring-[var(--primary)] ring-inset' : ''}`}
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
      >
        {/* 拖拽提示 */}
        {isDragging && (
          <div className="absolute inset-0 z-50 bg-[var(--primary)]/10 backdrop-blur-sm flex items-center justify-center pointer-events-none">
            <div className="text-center space-y-2">
              <Upload size={28} className="mx-auto text-[var(--primary)]" />
              <p className="text-xs font-medium text-[var(--primary)]">释放以导入参考图</p>
            </div>
          </div>
        )}
        <div className="px-4 py-3 border-b border-[var(--border-soft)] flex items-center gap-2">
          <Sparkles size={14} className="text-[var(--primary)]" />
          <h2 className="text-xs font-bold tracking-wide">AI 素材生成</h2>
        </div>

        <div className="flex-1 overflow-y-auto scroll-area px-4 py-3 space-y-3">
          {/* 模型预设 */}
          <div className="panel-sub p-3 space-y-2">
            <p className="text-[11px] font-semibold text-neutral-300 flex items-center gap-1.5"><ChevronDown size={12} /> 模型预设</p>
            <div className="flex gap-1.5">
              <select
                className="flex-1 panel-sub px-2 py-1.5 text-xs outline-none bg-transparent appearance-none cursor-pointer focus:border-[var(--primary)]/50"
                value={activePresetId || ''}
                onChange={(e) => { if (e.target.value) switchPreset(e.target.value); }}
              >
                <option value="">-- 选择预设 --</option>
                <optgroup label="内置预设">
                  {allPresets.filter((p) => p.builtIn).map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </optgroup>
                {allPresets.some((p) => !p.builtIn) && (
                  <optgroup label="我的预设">
                    {allPresets.filter((p) => !p.builtIn).map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </optgroup>
                )}
              </select>
              <button
                className="shrink-0 px-2 py-1.5 panel-sub text-xs text-neutral-400 hover:text-[var(--primary)] transition-colors"
                title="保存当前配置为预设"
                onClick={() => { setShowSaveDialog(true); setPresetName(''); }}
              >
                <Save size={13} />
              </button>
              {activePresetId && !allPresets.find((p) => p.id === activePresetId)?.builtIn && (
                <button
                  className="shrink-0 px-2 py-1.5 panel-sub text-xs text-neutral-400 hover:text-red-400 transition-colors"
                  title="删除此预设"
                  onClick={() => { if (confirm('确定删除该预设？')) deletePreset(activePresetId); }}
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>
            {showSaveDialog && (
              <div className="flex gap-1.5">
                <input
                  className="flex-1 panel-sub px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]/50"
                  placeholder="输入预设名称"
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && presetName.trim()) {
                      saveAsPreset(presetName.trim(), modelConfig);
                      setShowSaveDialog(false);
                    }
                    if (e.key === 'Escape') setShowSaveDialog(false);
                  }}
                  autoFocus
                />
                <button
                  className="shrink-0 px-2.5 py-1.5 text-xs bg-[var(--primary)] text-white rounded-md disabled:opacity-50"
                  disabled={!presetName.trim()}
                  onClick={() => { saveAsPreset(presetName.trim(), modelConfig); setShowSaveDialog(false); }}
                >
                  保存
                </button>
                <button
                  className="shrink-0 px-2 py-1.5 text-xs text-neutral-400 hover:text-neutral-200"
                  onClick={() => setShowSaveDialog(false)}
                >
                  取消
                </button>
              </div>
            )}
          </div>

          {/* 接口配置（可收起） */}
          <div className="panel-sub p-3 space-y-2">
            <button
              className="w-full flex items-center justify-between text-[11px] font-semibold text-neutral-300"
              onClick={() => setConfigExpanded(!configExpanded)}
            >
              <span className="flex items-center gap-1.5"><LinkIcon size={12} /> 接口配置</span>
              {configExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            </button>
            <AnimatePresence>
              {configExpanded && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden space-y-2"
                >
                  <input className="w-full panel-sub px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]/50" placeholder="Base URL，如 https://api.openai.com" value={modelConfig.baseUrl} onChange={(e) => setModelConfig((s) => ({ ...s, baseUrl: e.target.value }))} />
                  <input className="w-full panel-sub px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]/50" placeholder="API Key（可留空）" type="password" value={modelConfig.apiKey} onChange={(e) => setModelConfig((s) => ({ ...s, apiKey: e.target.value }))} />
                  <input className="w-full panel-sub px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]/50" placeholder="模型名，如 gpt-image-1" value={modelConfig.model} onChange={(e) => setModelConfig((s) => ({ ...s, model: e.target.value }))} />
                  <input className="w-full panel-sub px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]/50" placeholder="图片路径 /v1/images/generations" value={modelConfig.imageGeneratePath} onChange={(e) => setModelConfig((s) => ({ ...s, imageGeneratePath: e.target.value }))} />
                  <input className="w-full panel-sub px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]/50" placeholder="视频路径 /v1/videos/generations" value={modelConfig.videoGeneratePath} onChange={(e) => setModelConfig((s) => ({ ...s, videoGeneratePath: e.target.value }))} />
                  <input className="w-full panel-sub px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]/50" placeholder="任务查询 /v1/tasks/:id" value={modelConfig.taskStatusPath} onChange={(e) => setModelConfig((s) => ({ ...s, taskStatusPath: e.target.value }))} />
                  <input className="w-full panel-sub px-2.5 py-1.5 text-xs outline-none focus:border-[var(--primary)]/50" placeholder="imgbb API Key（图生视频/关键帧需要）" type="password" value={modelConfig.imgbbApiKey || ''} onChange={(e) => setModelConfig((s) => ({ ...s, imgbbApiKey: e.target.value }))} />
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* 生成类型 */}
          <div className="panel-sub p-3 space-y-2">
            <p className="text-[11px] font-semibold text-neutral-300 flex items-center gap-1.5"><KeyRound size={12} /> 生成参数</p>
            <div className="flex gap-2">
              <button className={`flex-1 py-1.5 rounded-md text-xs font-semibold border transition-all ${payload.kind === 'image' ? 'bg-[var(--primary)] border-[var(--primary)] text-white' : 'panel-sub text-neutral-400 hover:text-neutral-200'}`} onClick={() => setPayload((s) => ({ ...s, kind: 'image', size: '1024x1024' }))}>
                <ImageIcon size={12} className="inline mr-1" />图片
              </button>
              <button className={`flex-1 py-1.5 rounded-md text-xs font-semibold border transition-all ${payload.kind === 'video' ? 'bg-[var(--primary)] border-[var(--primary)] text-white' : 'panel-sub text-neutral-400 hover:text-neutral-200'}`} onClick={() => setPayload((s) => ({ ...s, kind: 'video', size: '1152x768' }))}>
                <Clapperboard size={12} className="inline mr-1" />视频
              </button>
            </div>

            {/* 视频子模式选择 */}
            {payload.kind === 'video' && (
              <div className="flex gap-1.5">
                {([['text2video', '文生视频'], ['image2video', '图生视频'], ['keyframes', '关键帧']] as const).map(([mode, label]) => (
                  <button key={mode} className={`flex-1 py-1 rounded text-[10px] font-medium border transition-all ${payload.videoMode === mode ? 'bg-blue-600/20 border-blue-500/50 text-blue-300' : 'border-neutral-700 text-neutral-500 hover:text-neutral-300'}`} onClick={() => setPayload((s) => ({ ...s, videoMode: mode }))}>
                    {label}
                  </button>
                ))}
              </div>
            )}

            {/* 图片子模式选择 */}
            {payload.kind === 'image' && (
              <div className="flex gap-1.5">
                {([['text2image', '文生图'], ['image2image', '图生图']] as const).map(([mode, label]) => (
                  <button key={mode} className={`flex-1 py-1 rounded text-[10px] font-medium border transition-all ${payload.imageMode === mode ? 'bg-blue-600/20 border-blue-500/50 text-blue-300' : 'border-neutral-700 text-neutral-500 hover:text-neutral-300'}`} onClick={() => setPayload((s) => ({ ...s, imageMode: mode }))}>
                    {label}
                  </button>
                ))}
              </div>
            )}

            <textarea className="w-full panel-sub px-2.5 py-2 text-xs min-h-[100px] resize-none outline-none focus:border-[var(--primary)]/50" placeholder="描述你要生成的素材内容..." value={payload.prompt} onChange={(e) => setPayload((s) => ({ ...s, prompt: e.target.value }))} />
            <textarea className="w-full panel-sub px-2.5 py-2 text-xs min-h-[50px] resize-none outline-none focus:border-[var(--primary)]/50" placeholder="负向提示词（可选）" value={payload.negativePrompt || ''} onChange={(e) => setPayload((s) => ({ ...s, negativePrompt: e.target.value }))} />

            {/* 视频参数：时长（所有视频模式）+ 尺寸（仅文生视频） */}
            {payload.kind === 'video' && (
              <div className={`grid gap-2 ${payload.videoMode === 'text2video' ? 'grid-cols-2' : 'grid-cols-1'}`}>
                <select className="panel-sub px-2 py-1.5 text-xs outline-none bg-transparent cursor-pointer" value={payload.durationSec || 5} onChange={(e) => setPayload((s) => ({ ...s, durationSec: Number(e.target.value) }))}>
                  <option value={3}>~3s (81帧)</option>
                  <option value={5}>~5s (121帧)</option>
                  <option value={7}>~7s (161帧)</option>
                  <option value={10}>~10s (241帧)</option>
                  <option value={13}>~13s (321帧)</option>
                  <option value={18}>~18s (441帧)</option>
                </select>
                {payload.videoMode === 'text2video' && (
                  <select className="panel-sub px-2 py-1.5 text-xs outline-none bg-transparent cursor-pointer" value={payload.size} onChange={(e) => setPayload((s) => ({ ...s, size: e.target.value }))}>
                    <option value="1152x768">1152×768 (推荐)</option>
                    <option value="768x1152">768×1152 (竖屏)</option>
                    <option value="1920x1080">1920×1080 (FHD)</option>
                    <option value="1080x1920">1080×1920 (FHD竖)</option>
                    <option value="1280x720">1280×720 (HD)</option>
                    <option value="720x1280">720×1280 (HD竖)</option>
                    <option value="1024x1024">1024×1024 (方形)</option>
                  </select>
                )}
              </div>
            )}

            {/* 图片参数：尺寸 + 数量 */}
            {payload.kind === 'image' && (() => {
              const isSeedream = /seedream/i.test(modelConfig.model) || /\/ark-api|volces\.com/.test(modelConfig.baseUrl);
              return (
              <div className="grid grid-cols-2 gap-2">
                {isSeedream ? (
                  <select className="panel-sub px-2 py-1.5 text-xs outline-none bg-transparent cursor-pointer" value={/^\d+K$/i.test(payload.size || '') ? payload.size : '2K'} onChange={(e) => setPayload((s) => ({ ...s, size: e.target.value }))}>
                    <option value="1K">1K</option>
                    <option value="2K">2K (推荐)</option>
                    <option value="4K">4K</option>
                  </select>
                ) : (
                <select className="panel-sub px-2 py-1.5 text-xs outline-none bg-transparent cursor-pointer" value={payload.size} onChange={(e) => setPayload((s) => ({ ...s, size: e.target.value }))}>
                  <option value="1024x1024">1024×1024</option>
                  <option value="1024x768">1024×768</option>
                  <option value="768x1024">768×1024</option>
                  <option value="1536x1024">1536×1024</option>
                  <option value="1024x1536">1024×1536</option>
                  <option value="2048x2048">2048×2048</option>
                </select>
                )}
                <select className="panel-sub px-2 py-1.5 text-xs outline-none bg-transparent cursor-pointer" value={payload.numImages || 1} onChange={(e) => setPayload((s) => ({ ...s, numImages: Number(e.target.value) }))}>
                  <option value={1}>1张</option>
                  <option value={2}>2张</option>
                  <option value={3}>3张</option>
                  <option value={4}>4张</option>
                </select>
              </div>
              );
            })()}
          </div>

          {/* 图生图参考图 - 仅图生图模式 */}
          {payload.kind === 'image' && payload.imageMode === 'image2image' && (
            <div className="panel-sub p-3 space-y-2">
              <p className="text-[11px] font-semibold text-neutral-300 flex items-center gap-1.5">
                <Upload size={12} /> 参考图片
              </p>
              <input ref={fileInputRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => handleFileUpload(e.target.files, 'ref')} />
              <div
                className="w-full border border-dashed border-neutral-700 rounded-lg p-3 flex flex-col items-center gap-1.5 cursor-pointer hover:border-[var(--primary)]/50 transition-colors"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={16} className="text-neutral-500" />
                <p className="text-[10px] text-neutral-500">点击上传参考图片（最多14张）</p>
              </div>
              {refImages.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {refImages.map((img, i) => (
                    <div key={i} className="relative w-16 h-16 rounded overflow-hidden group bg-neutral-900/60 flex items-center justify-center">
                      <img src={img} alt="" className="max-w-full max-h-full w-auto h-auto object-contain" />
                      <button className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity" onClick={() => setRefImages((prev) => prev.filter((_, idx) => idx !== i))}>
                        <X size={12} className="text-white" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 图生视频 - 上传首帧 */}
          {payload.kind === 'video' && payload.videoMode === 'image2video' && (
            <div className="panel-sub p-3 space-y-2">
              <p className="text-[11px] font-semibold text-neutral-300 flex items-center gap-1.5"><Film size={12} /> 参考图（首帧）</p>
              <input ref={firstFrameRef} type="file" accept="image/*" className="hidden" onChange={(e) => handleFileUpload(e.target.files, 'first')} />
              {firstFrame ? (
                <div className="relative w-full h-24 rounded overflow-hidden group">
                  <img src={firstFrame} alt="" className="w-full h-full object-cover" />
                  <button className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity" onClick={() => setFirstFrame('')}>
                    <X size={12} className="text-white" />
                  </button>
                </div>
              ) : (
                <div className="w-full h-20 border border-dashed border-neutral-700 rounded-lg flex flex-col items-center justify-center cursor-pointer hover:border-[var(--primary)]/50 transition-colors" onClick={() => firstFrameRef.current?.click()}>
                  <Upload size={16} className="text-neutral-500" />
                  <p className="text-[10px] text-neutral-500 mt-1">上传首帧图片</p>
                </div>
              )}
              <p className="text-[10px] text-neutral-600">模型将基于此图片生成视频动画</p>
            </div>
          )}

          {/* 关键帧模式 - 上传首尾帧 */}
          {payload.kind === 'video' && payload.videoMode === 'keyframes' && (
            <div className="panel-sub p-3 space-y-2">
              <p className="text-[11px] font-semibold text-neutral-300 flex items-center gap-1.5"><Film size={12} /> 首尾帧</p>
              <input ref={firstFrameRef} type="file" accept="image/*" className="hidden" onChange={(e) => handleFileUpload(e.target.files, 'first')} />
              <input ref={lastFrameRef} type="file" accept="image/*" className="hidden" onChange={(e) => handleFileUpload(e.target.files, 'last')} />
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <span className="text-[10px] text-neutral-500">首帧</span>
                  {firstFrame ? (
                    <div className="relative w-full rounded overflow-hidden group bg-neutral-900/60 flex items-center justify-center" style={{ minHeight: 64, maxHeight: 200 }}>
                      <img src={firstFrame} alt="" className="max-w-full max-h-[200px] w-auto h-auto object-contain" />
                      <button className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity" onClick={() => setFirstFrame('')}>
                        <X size={12} className="text-white" />
                      </button>
                    </div>
                  ) : (
                    <div className="w-full h-16 border border-dashed border-neutral-700 rounded flex items-center justify-center cursor-pointer hover:border-[var(--primary)]/50 transition-colors" onClick={() => firstFrameRef.current?.click()}>
                      <Upload size={12} className="text-neutral-600" />
                    </div>
                  )}
                </div>
                <div className="space-y-1">
                  <span className="text-[10px] text-neutral-500">尾帧</span>
                  {lastFrame ? (
                    <div className="relative w-full rounded overflow-hidden group bg-neutral-900/60 flex items-center justify-center" style={{ minHeight: 64, maxHeight: 200 }}>
                      <img src={lastFrame} alt="" className="max-w-full max-h-[200px] w-auto h-auto object-contain" />
                      <button className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity" onClick={() => setLastFrame('')}>
                        <X size={12} className="text-white" />
                      </button>
                    </div>
                  ) : (
                    <div className="w-full h-16 border border-dashed border-neutral-700 rounded flex items-center justify-center cursor-pointer hover:border-[var(--primary)]/50 transition-colors" onClick={() => lastFrameRef.current?.click()}>
                      <Upload size={12} className="text-neutral-600" />
                    </div>
                  )}
                </div>
              </div>
              <p className="text-[10px] text-neutral-600">上传首尾帧，模型将生成两帧之间的过渡视频</p>
            </div>
          )}
        </div>

        {/* 底部生成按钮 */}
        <div className="px-4 py-3 border-t border-[var(--border-soft)] bg-[var(--bg-elev)]/80 shrink-0">
          <button className="btn-primary w-full h-10 text-sm" disabled={isGenerating} onClick={onGenerate}>
            {isGenerating ? <LoaderCircle size={16} className="animate-spin" /> : <Sparkles size={16} />}
            {isGenerating ? '生成中...' : '立即生成'}
          </button>
        </div>
      </aside>

      {/* 右侧：结果展示 */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* 顶栏 */}
        <div className="h-10 shrink-0 border-b border-[var(--border-soft)] px-5 flex items-center justify-between bg-[var(--bg-elev)]/40">
          <div className="flex items-center gap-4 text-[11px]">
            <span className="text-neutral-400">任务 {stats.total}</span>
            <span className="text-green-400">成功 {stats.ok}</span>
            <span className="text-red-400">失败 {stats.fail}</span>
       </div>
          {latestTask && (
            <div className="text-[11px] text-neutral-500 flex items-center gap-1.5">
              <Clock3 size={12} />
              {TASK_STATUS_TEXT[latestTask.status]} {latestTask.progress > 0 && latestTask.progress < 100 ? `${latestTask.progress}%` : ''}
            </div>
          )}
        </div>

        {/* 内容区 - 单列大卡片布局 */}
        <div className="flex-1 min-h-0 overflow-y-auto scroll-area p-5">
          {tasks.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center gap-4 text-neutral-500">
              <div className="w-20 h-20 rounded-full bg-[var(--bg-elev-2)] border border-dashed border-neutral-700 flex items-center justify-center">
                <Sparkles size={28} className="text-neutral-600" />
              </div>
              <p className="text-sm text-neutral-400">暂无生成结果</p>
              <p className="text-xs text-neutral-600">在左侧输入描述并点击"立即生成"开始创作</p>
            </div>
          ) : (
            <div className="space-y-5">
              {tasks.map((task) => (
                <motion.div key={task.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="panel p-4">
                  {/* 卡片头部 */}
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-neutral-800 text-neutral-400 font-mono">{task.model}</span>
                        <span className="text-[10px] text-neutral-500">{task.kind === 'image' ? (task.imageMode === 'image2image' ? '图生图' : '文生图') : (task.videoMode === 'image2video' ? '图生视频' : task.videoMode === 'keyframes' ? '关键��' : '文生视频')}</span>
                        <span className="text-[10px] text-neutral-600">{new Date(task.createdAt).toLocaleString()}</span>
                      </div>
                      <p className="text-xs font-medium mt-1.5 text-neutral-200 leading-relaxed">{task.prompt}</p>
                    </div>
                    <div className="shrink-0 flex items-center gap-1 text-[11px]">
                      {task.status === 'succeeded' && <CheckCircle2 size={13} className="text-green-400" />}
                      {task.status === 'failed' && <AlertTriangle size={13} className="text-red-400" />}
                      {(task.status === 'queued' || task.status === 'running') && <LoaderCircle size={13} className="animate-spin text-blue-400" />}
                      <span className="text-neutral-400">{TASK_STATUS_TEXT[task.status]}</span>
                    </div>
                  </div>

                  {/* 进度条 */}
                  {task.status === 'running' && task.progress > 0 && (
                    <div className="w-full h-1.5 bg-neutral-800 rounded-full overflow-hidden mb-3">
                      <div className="h-full bg-[var(--primary)] transition-all rounded-full" style={{ width: `${task.progress}%` }} />
                    </div>
                  )}

                  {task.errorMessage && <p className="text-[11px] text-red-400 mb-3">{task.errorMessage}</p>}

                  {/* 生成中动效 - 卡片内展示区 */}
                  {(task.status === 'queued' || task.status === 'running') && task.resultUrls.length === 0 && (
                    <div className="relative rounded-xl overflow-hidden bg-neutral-900 min-h-[320px] max-h-[560px] flex items-center justify-center">
                      {/* 模糊流光动态背景 */}
                      <div className="absolute inset-0 overflow-hidden">
                        <div className="absolute inset-0 bg-neutral-900/90" />
                        <div className="absolute -inset-[50%] animate-[spin_8s_linear_infinite]">
                          <div className="absolute top-1/4 left-1/4 w-[40%] h-[40%] rounded-full bg-gradient-to-r from-purple-500/30 via-blue-500/20 to-cyan-400/30 blur-3xl" />
                          <div className="absolute bottom-1/4 right-1/4 w-[35%] h-[35%] rounded-full bg-gradient-to-r from-pink-500/25 via-violet-500/20 to-indigo-400/25 blur-3xl" />
                        </div>
                        <div className="absolute -inset-[50%] animate-[spin_12s_linear_infinite_reverse]">
                          <div className="absolute top-1/3 right-1/3 w-[30%] h-[30%] rounded-full bg-gradient-to-br from-emerald-500/20 via-teal-400/15 to-blue-500/20 blur-3xl" />
                        </div>
                      </div>
                      {/* 中心内容 */}
                      <div className="relative flex flex-col items-center gap-4 z-10">
                        <div className="relative w-14 h-14 flex items-center justify-center">
                          <div className="absolute inset-0 rounded-full border-2 border-transparent border-t-[var(--primary)] border-r-[var(--primary)]/50 animate-spin" />
                          <div className="absolute inset-1 rounded-full border-2 border-transparent border-b-purple-400/60 border-l-purple-400/30 animate-[spin_1.5s_linear_infinite_reverse]" />
                          <Sparkles size={20} className="text-[var(--primary)] animate-pulse" />
                        </div>
                        <div className="text-center space-y-1.5">
                          <p className="text-sm font-medium text-neutral-200">AI 正在创作中</p>
                          <p className="text-[11px] text-neutral-400">
                            {task.kind === 'video' ? '视频生成可能需要1-3分钟，请耐心等待...' : '图片正在生成，请稍候...'}
                          </p>
                        </div>
                        {task.progress > 0 && task.progress < 100 && (
                          <div className="w-40 h-1.5 bg-neutral-800/80 rounded-full overflow-hidden">
                            <motion.div
                              className="h-full bg-gradient-to-r from-[var(--primary)] to-purple-400 rounded-full"
                              initial={{ width: 0 }}
                              animate={{ width: `${task.progress}%` }}
                              transition={{ duration: 0.3 }}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* 素材展示 - 大尺寸完整展示 */}
                  {task.resultUrls.length > 0 && (
                    <div className="space-y-3">
                      {task.resultUrls.map((url, idx) => (
                        <div key={idx} className="relative group rounded-xl overflow-hidden bg-neutral-900">
                          {/* 模糊背景层*/}
                          <div className="absolute inset-0">
                            {isVideoUrl(url) ? (
                              <div className="w-full h-full bg-neutral-900" />
                            ) : (
                              <img src={url} alt="" className="w-full h-full object-cover blur-2xl opacity-30 scale-110" />
                            )}
                          </div>
                          {/* 实际内容 */}
                          <div className="relative flex items-center justify-center min-h-[320px] max-h-[560px]">
                            {isVideoUrl(url) ? (
                              <video src={url} controls className="max-w-full max-h-[560px] rounded-lg" />
                            ) : (
                              <img src={url} alt="result" className="max-w-full max-h-[560px] object-contain rounded-lg" />
                            )}
                          </div>
                          {/* 悬浮操作按钮 */}
                          <div className="absolute top-3 right-3 flex gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                            <button
                              className="bg-black/60 backdrop-blur-sm rounded-full p-2 hover:bg-black/80 transition-colors"
                              title="存入素材仓库"
                              onClick={() => saveToLibrary(url, task.kind, task.prompt)}
                            >
                              <Package size={14} className="text-white" />
                            </button>
                            <a href={url} target="_blank" rel="noreferrer" className="bg-black/60 backdrop-blur-sm rounded-full p-2 hover:bg-black/80 transition-colors">
                              <Download size={14} className="text-white" />
                            </a>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* 底部操作 */}
                  <div className="mt-3 flex items-center justify-end">
                    <button className="flex items-center gap-1 text-[11px] text-neutral-500 hover:text-[var(--primary)] transition-colors" onClick={() => setPayload((s) => ({ ...s, kind: task.kind, prompt: task.prompt }))}>
                      <RefreshCw size={11} /> 一键同款
                    </button>
                  </div>
                </motion.div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};