# 天昭图片召回 · 1.6
运行 npm run start:server，浏览器打开 http://127.0.0.1:18745/local/photo-guide 。首次打开从数据仓库下载 1148 款的商品缩略图、目录分类、OCR 材质行和十组 CLIP 主题相似度，运行查询无需模型密钥。离线使用时可将环境变量 LUMAFLOW_PHOTO_CATALOG 指向数据仓库的 photo-retrieval/v1.6/catalog.json。页面按词表识别中文意图、按分类与材质筛选，再用离线视觉分数排序。当前入口是独立找灯页面，未接入 Chat 回复和微信发送。

实验来源：williamtomallory-lgtm/lumaflow-sales-hub 的 tianzhao-2hong-20261208 release。脚本按原实验目录运行。使用独立工作目录，Python 安装 numpy pillow onnxruntime tokenizers；安装 tesseract 和中文简体训练数据 chi_sim.traineddata。下载 release 的 01-products.zip 和 dual-local-1187-index.csv；从 Xenova/clip-vit-base-patch32 下载 tokenizer.json、onnx/vision_model_quantized.onnx 和 onnx/text_model_quantized.onnx，模型分别保存为 vision.onnx、text.onnx。
依次运行 collect.py、recognize.py、finish.py、encode.py、build.py。collect.py 下载24个分卷，需要网络、磁盘和较长时间。build.py 会输出 photo.sqlite 和展示页面。customer-tests.json 保留五种客户问法的实验候选。
