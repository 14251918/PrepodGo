const fs = require('fs');
const path = require('path');
const { withDangerousMod, withAppBuildGradle, withGradleProperties } = require('expo/config-plugins');

function patchVisionCameraFaceDetection(projectRoot) {
  const baseDir = path.join(
    projectRoot,
    'node_modules',
    'vision-camera-face-detection',
    'android',
    'src',
    'main',
    'java',
    'com',
    'margelo',
    'nitro',
    'visioncamerafacedetection'
  );

  if (!fs.existsSync(baseDir)) {
    console.warn('withTfliteModel: папка vision-camera-face-detection не найдена:', baseDir);
    return;
  }

  // 0. extensions/FaceDetectorOptions+toMLFaceDetectorOptions.kt
  // Исправляем сравнение enum PerformanceMode (ACCURATE vs "accurate").
  const optionsExtPath = path.join(
    baseDir,
    'extensions',
    'FaceDetectorOptions+toMLFaceDetectorOptions.kt'
  );
  if (fs.existsSync(optionsExtPath)) {
    fs.writeFileSync(
      optionsExtPath,
      `package com.margelo.nitro.visioncamerafacedetection.extensions

import com.margelo.nitro.visioncamerafacedetection.FaceScannerOptions
import com.margelo.nitro.visioncamerafacedetection.FaceScannerOutputOptions
import com.margelo.nitro.visioncamerafacedetection.TensorFaceOptions
import com.google.mlkit.vision.face.FaceDetectorOptions as MLFaceDetectorOptions

fun FaceScannerOptions.toMLFaceDetectorOptions(): MLFaceDetectorOptions {
  return buildMLFaceDetectorOptions(
    performanceMode,
    runLandmarks,
    runContours,
    runClassifications,
    minFaceSize,
    trackingEnabled
  )
}

fun FaceScannerOutputOptions.toMLFaceDetectorOptions(): MLFaceDetectorOptions {
  return buildMLFaceDetectorOptions(
    performanceMode,
    runLandmarks,
    runContours,
    runClassifications,
    minFaceSize,
    trackingEnabled
  )
}

fun TensorFaceOptions.toMLFaceDetectorOptions(): MLFaceDetectorOptions {
  return buildMLFaceDetectorOptions(
    performanceMode,
    runLandmarks,
    runContours,
    runClassifications,
    minFaceSize,
    trackingEnabled
  )
}

private fun buildMLFaceDetectorOptions(
  performanceMode: Any?,
  runLandmarks: Boolean?,
  runContours: Boolean?,
  runClassifications: Boolean?,
  minFaceSize: Double?,
  trackingEnabled: Boolean?
): MLFaceDetectorOptions {
  var performanceModeValue = MLFaceDetectorOptions.PERFORMANCE_MODE_FAST
  var landmarkModeValue = MLFaceDetectorOptions.LANDMARK_MODE_NONE
  var classificationModeValue = MLFaceDetectorOptions.CLASSIFICATION_MODE_NONE
  var contourModeValue = MLFaceDetectorOptions.CONTOUR_MODE_NONE

  if (performanceMode?.toString()?.equals("accurate", ignoreCase = true) == true) {
    performanceModeValue = MLFaceDetectorOptions.PERFORMANCE_MODE_ACCURATE
  }

  if (runLandmarks == true) {
    landmarkModeValue = MLFaceDetectorOptions.LANDMARK_MODE_ALL
  }

  if (runContours == true) {
    contourModeValue = MLFaceDetectorOptions.CONTOUR_MODE_ALL
  }

  if (runClassifications == true) {
    classificationModeValue = MLFaceDetectorOptions.CLASSIFICATION_MODE_ALL
  }

  val optionsBuilder = MLFaceDetectorOptions
    .Builder()
    .setPerformanceMode(performanceModeValue)
    .setLandmarkMode(landmarkModeValue)
    .setContourMode(contourModeValue)
    .setClassificationMode(classificationModeValue)
    .setMinFaceSize((minFaceSize ?: 0.15).toFloat())

  if (trackingEnabled == true) {
    optionsBuilder.enableTracking()
  }

  return optionsBuilder.build()
}
`,
      'utf8'
    );
  }

  // 1. extensions/FaceHelper.kt
  // Каноническое 5-точечное выравнивание ArcFace (Umeyama 2D similarity), flip-TTA
  // и световые/теневые аугментации эталонов.
  const faceHelperPath = path.join(baseDir, 'extensions', 'FaceHelper.kt');
  if (fs.existsSync(faceHelperPath)) {
    fs.writeFileSync(
      faceHelperPath,
      `package com.margelo.nitro.visioncamerafacedetection.extensions

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.PointF
import android.util.Base64
import androidx.core.graphics.createBitmap
import com.google.mlkit.vision.face.Face
import com.google.mlkit.vision.face.FaceLandmark
import org.tensorflow.lite.Interpreter
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.max
import kotlin.math.pow
import kotlin.math.sqrt

var interpreter: Interpreter? = null
var TF_OD_API_INPUT_SIZE: Int = 112
var TF_OD_API_OUTPUT_SIZE: Int = 512

// Канонические 5 опорных точек шаблона ArcFace 112x112:
// левый глаз, правый глаз, кончик носа, левый угол рта, правый угол рта (в координатах изображения).
private val ARCFACE_REF_112 = arrayOf(
  floatArrayOf(38.2946f, 51.6963f),
  floatArrayOf(73.5318f, 51.5014f),
  floatArrayOf(56.0252f, 71.7366f),
  floatArrayOf(41.5493f, 92.3655f),
  floatArrayOf(70.7299f, 92.2041f)
)

// Таблицы пересчета яркости для аугментаций эталонов (тени / темный свет / засветка).
private val GAMMA_DARK_LUT = FloatArray(256) { i ->
  ((i / 255.0).pow(1.40) * 255.0).toFloat()
}
private val GAMMA_BRIGHT_LUT = FloatArray(256) { i ->
  ((i / 255.0).pow(0.72) * 255.0).toFloat()
}

fun refreshTensorDims() {
  val interp = interpreter ?: return
  try {
    val inShape = interp.getInputTensor(0).shape()
    if (inShape.size >= 3 && inShape[1] > 0) {
      TF_OD_API_INPUT_SIZE = inShape[1]
    }
    val outShape = interp.getOutputTensor(0).shape()
    if (outShape.isNotEmpty()) {
      val last = outShape[outShape.size - 1]
      if (last > 0) {
        TF_OD_API_OUTPUT_SIZE = last
      }
    }
  } catch (_: Throwable) {}
}

// Замкнутое решение задачи Umeyama для 2D similarity-трансформации (поворот + масштаб + сдвиг, без отражения).
private fun computeSimilarityMatrix(src: List<PointF>, dst: List<PointF>): Matrix? {
  val n = src.size
  if (n < 2 || n != dst.size) return null

  var sx = 0.0
  var sy = 0.0
  var dx = 0.0
  var dy = 0.0
  for (i in 0 until n) {
    sx += src[i].x
    sy += src[i].y
    dx += dst[i].x
    dy += dst[i].y
  }
  sx /= n
  sy /= n
  dx /= n
  dy /= n

  var denom = 0.0
  var aSum = 0.0
  var bSum = 0.0
  for (i in 0 until n) {
    val px = src[i].x - sx
    val py = src[i].y - sy
    val qx = dst[i].x - dx
    val qy = dst[i].y - dy
    denom += px * px + py * py
    aSum += px * qx + py * qy
    bSum += px * qy - py * qx
  }
  if (denom < 1e-3) return null

  val a = (aSum / denom).toFloat()
  val b = (bSum / denom).toFloat()
  val scaleSq = a * a + b * b
  if (!scaleSq.isFinite() || scaleSq < 1e-6f || scaleSq > 1e6f) return null

  val tx = (dx - (a * sx - b * sy)).toFloat()
  val ty = (dy - (b * sx + a * sy)).toFloat()

  val m = Matrix()
  m.setValues(
    floatArrayOf(
      a, -b, tx,
      b, a, ty,
      0f, 0f, 1f
    )
  )
  return m
}

// Вырезает и выравнивает лицо к каноническому шаблону ArcFace (112x112) по 5 опорным точкам ML Kit.
// При неполном наборе точек плавно откатывается к 3 точкам (глаза + нос), 2 глазам или рамке лица.
fun extractAlignedFaceBitmap(source: Bitmap, face: Face, inputSize: Int): Bitmap {
  val out = createBitmap(inputSize, inputSize, Bitmap.Config.ARGB_8888)
  val scaleRef = inputSize / 112.0f

  val e1 = face.getLandmark(FaceLandmark.LEFT_EYE)?.position
  val e2 = face.getLandmark(FaceLandmark.RIGHT_EYE)?.position
  val nose = face.getLandmark(FaceLandmark.NOSE_BASE)?.position
  val m1 = face.getLandmark(FaceLandmark.MOUTH_LEFT)?.position
  val m2 = face.getLandmark(FaceLandmark.MOUTH_RIGHT)?.position

  var alignMatrix: Matrix? = null

  if (e1 != null && e2 != null) {
    // Упорядочиваем глаза слева направо в координатах изображения, чтобы не зависеть от зеркальности.
    val eyeL = if (e1.x <= e2.x) e1 else e2
    val eyeR = if (e1.x <= e2.x) e2 else e1
    val eyeDist = hypotF(eyeR.x - eyeL.x, eyeR.y - eyeL.y)

    if (eyeDist >= 6f) {
      val srcPts = ArrayList<PointF>(5)
      val dstPts = ArrayList<PointF>(5)
      srcPts.add(eyeL)
      dstPts.add(PointF(ARCFACE_REF_112[0][0] * scaleRef, ARCFACE_REF_112[0][1] * scaleRef))
      srcPts.add(eyeR)
      dstPts.add(PointF(ARCFACE_REF_112[1][0] * scaleRef, ARCFACE_REF_112[1][1] * scaleRef))

      // Проверяем, что нос действительно ниже линии глаз вдоль нормали.
      val ex = (eyeR.x - eyeL.x) / eyeDist
      val ey = (eyeR.y - eyeL.y) / eyeDist
      val downX = -ey
      val downY = ex
      val midX = (eyeL.x + eyeR.x) * 0.5f
      val midY = (eyeL.y + eyeR.y) * 0.5f

      if (nose != null) {
        val noseDown = (nose.x - midX) * downX + (nose.y - midY) * downY
        if (noseDown > eyeDist * 0.15f && noseDown < eyeDist * 1.4f) {
          srcPts.add(nose)
          dstPts.add(PointF(ARCFACE_REF_112[2][0] * scaleRef, ARCFACE_REF_112[2][1] * scaleRef))
        }
      }

      if (m1 != null && m2 != null) {
        val proj1 = (m1.x - midX) * ex + (m1.y - midY) * ey
        val proj2 = (m2.x - midX) * ex + (m2.y - midY) * ey
        val mouthL = if (proj1 <= proj2) m1 else m2
        val mouthR = if (proj1 <= proj2) m2 else m1
        val mouthMidDown =
          (((mouthL.x + mouthR.x) * 0.5f) - midX) * downX +
            (((mouthL.y + mouthR.y) * 0.5f) - midY) * downY
        if (mouthMidDown > eyeDist * 0.5f && mouthMidDown < eyeDist * 2.2f) {
          srcPts.add(mouthL)
          dstPts.add(PointF(ARCFACE_REF_112[3][0] * scaleRef, ARCFACE_REF_112[3][1] * scaleRef))
          srcPts.add(mouthR)
          dstPts.add(PointF(ARCFACE_REF_112[4][0] * scaleRef, ARCFACE_REF_112[4][1] * scaleRef))
        }
      }

      alignMatrix = computeSimilarityMatrix(srcPts, dstPts)
    }
  }

  val matrix = alignMatrix ?: run {
    val bb = face.boundingBox
    val cx = bb.exactCenterX()
    val cy = bb.exactCenterY()
    val side = max(bb.width(), bb.height()).toFloat().coerceAtLeast(1f) * 1.08f
    val scale = inputSize.toFloat() / side
    var angleDeg = 0f
    if (e1 != null && e2 != null) {
      val leftPt = if (e1.x <= e2.x) e1 else e2
      val rightPt = if (e1.x <= e2.x) e2 else e1
      val dx = rightPt.x - leftPt.x
      val dy = rightPt.y - leftPt.y
      if (dx * dx + dy * dy > 16f) {
        val raw = Math.toDegrees(atan2(dy.toDouble(), dx.toDouble())).toFloat()
        if (abs(raw) <= 75f) angleDeg = raw
      }
    } else if (abs(face.headEulerAngleZ) <= 75f) {
      angleDeg = face.headEulerAngleZ
    }
    Matrix().apply {
      postTranslate(-cx, -cy)
      if (abs(angleDeg) > 1.0f) postRotate(-angleDeg)
      postScale(scale, scale)
      postTranslate(inputSize * 0.5f, inputSize * 0.5f)
    }
  }

  val canvas = Canvas(out)
  val paint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
  canvas.drawBitmap(source, matrix, paint)
  return out
}

private fun hypotF(dx: Float, dy: Float): Float = sqrt((dx * dx + dy * dy).toDouble()).toFloat()

private fun l2NormalizeInPlace(v: FloatArray): Boolean {
  var sum = 0.0
  for (x in v) sum += x * x
  if (!sum.isFinite() || sum <= 1e-12) return false
  val inv = (1.0 / sqrt(sum)).toFloat()
  for (i in v.indices) v[i] *= inv
  return true
}

class FaceHelper {

  private var cachedPixels: IntArray? = null
  private var cachedInputBuf: ByteBuffer? = null
  private var cachedOutArr: Array<FloatArray>? = null
  private var cachedSize: Int = 0
  private var cachedOutSize: Int = 0

  private fun ensureBuffers(size: Int, outSize: Int) {
    if (cachedPixels == null || cachedSize != size) {
      cachedPixels = IntArray(size * size)
      cachedInputBuf = ByteBuffer.allocateDirect(4 * size * size * 3).order(ByteOrder.nativeOrder())
      cachedSize = size
    }
    if (cachedOutArr == null || cachedOutSize != outSize) {
      cachedOutArr = Array(1) { FloatArray(outSize) }
      cachedOutSize = outSize
    }
  }

  private fun fillInputBuffer(
    pixels: IntArray,
    size: Int,
    flip: Boolean,
    mode: Int,
    buf: ByteBuffer
  ) {
    buf.rewind()
    val invW = 1.0f / max(size - 1, 1).toFloat()
    for (y in 0 until size) {
      val rowOffset = y * size
      for (x in 0 until size) {
        val srcX = if (flip) (size - 1 - x) else x
        val p = pixels[rowOffset + srcX]
        val r0 = (p shr 16) and 0xFF
        val g0 = (p shr 8) and 0xFF
        val b0 = p and 0xFF
        val rf: Float
        val gf: Float
        val bf: Float
        when (mode) {
          1 -> {
            // Тень слева (боковой свет справа)
            val s = (0.35f + 0.85f * (x * invW)).coerceIn(0.25f, 1.15f)
            rf = (r0 * s).coerceIn(0f, 255f)
            gf = (g0 * s).coerceIn(0f, 255f)
            bf = (b0 * s).coerceIn(0f, 255f)
          }
          2 -> {
            // Тень справа (боковой свет слева)
            val s = (1.20f - 0.85f * (x * invW)).coerceIn(0.25f, 1.15f)
            rf = (r0 * s).coerceIn(0f, 255f)
            gf = (g0 * s).coerceIn(0f, 255f)
            bf = (b0 * s).coerceIn(0f, 255f)
          }
          3 -> {
            // Приглушенное освещение
            rf = GAMMA_DARK_LUT[r0]
            gf = GAMMA_DARK_LUT[g0]
            bf = GAMMA_DARK_LUT[b0]
          }
          4 -> {
            // Яркое освещение / легкая засветка
            rf = GAMMA_BRIGHT_LUT[r0]
            gf = GAMMA_BRIGHT_LUT[g0]
            bf = GAMMA_BRIGHT_LUT[b0]
          }
          else -> {
            rf = r0.toFloat()
            gf = g0.toFloat()
            bf = b0.toFloat()
          }
        }
        buf.putFloat((rf - 127.5f) / 127.5f)
        buf.putFloat((gf - 127.5f) / 127.5f)
        buf.putFloat((bf - 127.5f) / 127.5f)
      }
    }
    buf.rewind()
  }

  // Считает L2-нормализованный эмбеддинг лица.
  // Всегда применяет flip-TTA (оригинал + зеркало), а при индексации эталонов (withShadowAugs = true)
  // дополнительно усредняет с синтетическими боковыми тенями и вариациями яркости.
  fun computeEmbedding(bitmap: Bitmap, withShadowAugs: Boolean): FloatArray? {
    val interp = interpreter ?: return null
    val size = TF_OD_API_INPUT_SIZE
    val outSize = TF_OD_API_OUTPUT_SIZE
    val needsScale = bitmap.width != size || bitmap.height != size
    val scaled =
      if (!needsScale) bitmap
      else Bitmap.createScaledBitmap(bitmap, size, size, true)

    try {
      val acc = FloatArray(outSize)
      synchronized(com.margelo.nitro.visioncamerafacedetection.HybridTensor::class.java) {
        ensureBuffers(size, outSize)
        val pixels = cachedPixels!!
        val inputBuf = cachedInputBuf!!
        val outArr = cachedOutArr!!
        scaled.getPixels(pixels, 0, size, 0, 0, size, size)

        fun addPass(flip: Boolean, mode: Int, weight: Float) {
          fillInputBuffer(pixels, size, flip, mode, inputBuf)
          interp.run(inputBuf, outArr)
          val v = outArr[0]
          if (l2NormalizeInPlace(v)) {
            for (i in 0 until outSize) acc[i] += v[i] * weight
          }
        }

        if (withShadowAugs) {
          addPass(false, 0, 2.0f)
          addPass(true, 0, 2.0f)
          addPass(false, 1, 0.6f)
          addPass(false, 2, 0.6f)
          addPass(false, 3, 0.6f)
          addPass(false, 4, 0.6f)
        } else {
          addPass(false, 0, 1.0f)
          addPass(true, 0, 1.0f)
        }
      }
      return if (l2NormalizeInPlace(acc)) acc else null
    } finally {
      if (needsScale && !scaled.isRecycled) scaled.recycle()
    }
  }

  fun bitmap2ByteBuffer(bitmap: Bitmap?): ByteBuffer {
    val size = TF_OD_API_INPUT_SIZE
    val buf = ByteBuffer.allocateDirect(4 * size * size * 3).order(ByteOrder.nativeOrder())
    if (bitmap == null) return buf
    val scaled =
      if (bitmap.width == size && bitmap.height == size) bitmap
      else Bitmap.createScaledBitmap(bitmap, size, size, true)
    val pixels = IntArray(size * size)
    scaled.getPixels(pixels, 0, size, 0, 0, size, size)
    fillInputBuffer(pixels, size, false, 0, buf)
    return buf
  }

  fun getBase64Image(bitmap: Bitmap): String? {
    val byteArrayOutputStream = ByteArrayOutputStream()
    bitmap.compress(Bitmap.CompressFormat.PNG, 100, byteArrayOutputStream)
    val byteArray = byteArrayOutputStream.toByteArray()
    return Base64.encodeToString(byteArray, Base64.DEFAULT)
  }
}
`,
      'utf8'
    );
  }

  // 2. HybridTensor.kt
  const hybridTensorPath = path.join(baseDir, 'HybridTensor.kt');
  if (fs.existsSync(hybridTensorPath)) {
    fs.writeFileSync(
      hybridTensorPath,
      `package com.margelo.nitro.visioncamerafacedetection

import android.graphics.BitmapFactory
import android.util.Base64
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.face.FaceDetection
import com.margelo.nitro.NitroModules
import com.margelo.nitro.core.NullType
import com.margelo.nitro.visioncamerafacedetection.extensions.FaceHelper
import com.margelo.nitro.visioncamerafacedetection.extensions.TF_OD_API_INPUT_SIZE
import com.margelo.nitro.visioncamerafacedetection.extensions.extractAlignedFaceBitmap
import com.margelo.nitro.visioncamerafacedetection.extensions.interpreter
import com.margelo.nitro.visioncamerafacedetection.extensions.refreshTensorDims
import com.margelo.nitro.visioncamerafacedetection.extensions.toMLFaceDetectorOptions
import org.tensorflow.lite.Interpreter
import java.io.FileInputStream
import java.nio.MappedByteBuffer
import java.nio.channels.FileChannel

class HybridTensor : HybridTensorFactorySpec() {

  private val context =
    NitroModules.applicationContext ?: throw Error("Face Tensor - No Context available!")

  override fun initTensor(modelName: String): String {
    val assetManager = context.assets
    val fileDescriptor = assetManager.openFd("$modelName.tflite")
    val inputStream = FileInputStream(fileDescriptor.fileDescriptor)
    val fileChannel = inputStream.channel
    val startOffset = fileDescriptor.startOffset
    val declaredLength = fileDescriptor.declaredLength
    val byteFile: MappedByteBuffer =
      fileChannel.map(FileChannel.MapMode.READ_ONLY, startOffset, declaredLength)
    val options = Interpreter.Options()
    options.numThreads = 4
    synchronized(HybridTensor::class.java) {
      interpreter?.close()
      interpreter = Interpreter(byteFile, options)
      interpreter?.allocateTensors()
      refreshTensorDims()
    }
    return "initialization tflite success $modelName"
  }

  override fun detectFromBase64(options: TensorFaceOptions): Variant_HybridFaceSpec_NullType {
    val runLandmarks = options.runLandmarks ?: false
    val runContours = options.runContours ?: false
    val runClassifications = options.runClassifications ?: false
    val trackingEnabled = options.trackingEnabled ?: false
    val isAccurate = options.performanceMode?.toString()?.equals("accurate", ignoreCase = true) == true
    val faceDetector = FaceDetection.getClient(
      options.toMLFaceDetectorOptions()
    )
    try {
      val decodedString = Base64.decode(options.base64Image, Base64.DEFAULT)
      val bmpStorageResult = BitmapFactory.decodeByteArray(decodedString, 0, decodedString.size)
        ?: return Variant_HybridFaceSpec_NullType.create(NullType.NULL)
      val mlImage = InputImage.fromBitmap(bmpStorageResult, 0)
      val config = FaceProcessConfig(
        width = mlImage.height.toDouble(),
        height = mlImage.width.toDouble(),
        scaleX = 1.0,
        scaleY = 1.0,
        runLandmarks,
        runContours,
        runClassifications,
        trackingEnabled
      )
      val task = faceDetector.process(mlImage)
      val faces = Tasks.await(task)
      if (faces.isEmpty()) {
        return Variant_HybridFaceSpec_NullType.create(NullType.NULL)
      }
      val face = faces.maxByOrNull { it.boundingBox.width() * it.boundingBox.height() } ?: faces[0]
      val helper = FaceHelper()

      // Если runLandmarks == false, вызывался только детектор рамки (MlKitFaceDetector):
      // не тратим время на прогон модели и кодирование PNG, но возвращаем все найденные лица в message (JSON).
      if (!runLandmarks || interpreter == null) {
        val facesJson = faces
          .sortedByDescending { it.boundingBox.width() * it.boundingBox.height() }
          .joinToString(prefix = "[", postfix = "]") { f ->
            val b = f.boundingBox
            val yaw = if (f.headEulerAngleY.isFinite()) f.headEulerAngleY else 0f
            val pitch = if (f.headEulerAngleX.isFinite()) f.headEulerAngleX else 0f
            val roll = if (f.headEulerAngleZ.isFinite()) f.headEulerAngleZ else 0f
            "{\\"x\\":\${b.left},\\"y\\":\${b.top},\\"w\\":\${b.width()},\\"h\\":\${b.height()},\\"yaw\\":\$yaw,\\"pitch\\":\$pitch,\\"roll\\":\$roll}"
          }
        if (!bmpStorageResult.isRecycled) bmpStorageResult.recycle()
        return Variant_HybridFaceSpec_NullType.create(
          HybridFace(
            face, config,
            base64 = "",
            data = emptyArray(),
            message = facesJson
          )
        )
      }

      val inputSize = TF_OD_API_INPUT_SIZE
      val bmpFaceStorage = extractAlignedFaceBitmap(bmpStorageResult, face, inputSize)
      val embedding = try {
        helper.computeEmbedding(bmpFaceStorage, withShadowAugs = isAccurate)
      } finally {
        if (!bmpFaceStorage.isRecycled) bmpFaceStorage.recycle()
        if (!bmpStorageResult.isRecycled) bmpStorageResult.recycle()
      }
      val arrayData: Array<String> = embedding?.map { it.toString() }?.toTypedArray() ?: emptyArray()
      return Variant_HybridFaceSpec_NullType.create(
        HybridFace(
          face, config,
          base64 = "",
          data = arrayData,
          message = "Successfully Get Face"
        )
      )
    } finally {
      faceDetector.close()
    }
  }
}
`,
      'utf8'
    );
  }

  // 3. HybridFaceScanner.kt
  const hybridScannerPath = path.join(baseDir, 'HybridFaceScanner.kt');
  if (fs.existsSync(hybridScannerPath)) {
    fs.writeFileSync(
      hybridScannerPath,
      `package com.margelo.nitro.visioncamerafacedetection

import androidx.camera.core.ExperimentalGetImage
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.internal.ImageConvertUtils
import com.google.mlkit.vision.face.FaceDetection
import com.margelo.nitro.NitroModules
import com.margelo.nitro.camera.HybridFrameSpec
import com.margelo.nitro.visioncamerafacedetection.extensions.FaceHelper
import com.margelo.nitro.visioncamerafacedetection.extensions.TF_OD_API_INPUT_SIZE
import com.margelo.nitro.visioncamerafacedetection.extensions.extractAlignedFaceBitmap
import com.margelo.nitro.visioncamerafacedetection.extensions.toInputImage
import com.margelo.nitro.visioncamerafacedetection.extensions.toMLFaceDetectorOptions

class HybridFaceScanner(
  options: FaceScannerOptions,
) : HybridFaceScannerSpec() {

  private val context =
    NitroModules.applicationContext ?: throw Error("Face Scanner - No Context available!")
  private val orientationManager = FaceDetectorOrientation.get(context.applicationContext)
  private val runLandmarks = options.runLandmarks ?: false
  private val runContours = options.runContours ?: false
  private val runClassifications = options.runClassifications ?: false
  private val trackingEnabled = options.trackingEnabled ?: false
  private val autoMode = options.autoMode ?: false
  private val cameraFacing: CameraPosition = options.cameraFacing ?: CameraPosition.FRONT
  private val windowWidth = options.windowWidth ?: 1.0
  private val windowHeight = options.windowHeight ?: 1.0
  private val faceDetector = FaceDetection.getClient(
    options.toMLFaceDetectorOptions()
  )

  @OptIn(ExperimentalGetImage::class)
  override fun scanFaces(
    frame: HybridFrameSpec
  ): Array<HybridFaceSpec> {
    val image = frame.toInputImage()
    val width = image.height.toDouble()
    val height = image.width.toDouble()
    val scaleX = if (autoMode) windowWidth / width else 1.0
    val scaleY = if (autoMode) windowHeight / height else 1.0
    val config = FaceProcessConfig(
      width,
      height,
      scaleX,
      scaleY,
      runLandmarks,
      runContours,
      runClassifications,
      trackingEnabled,
      autoMode,
      cameraFacing,
      orientation = orientationManager.orientation
    )
    val task = faceDetector.process(image)
    val rawFaces = Tasks.await(task)
    if (rawFaces.isEmpty()) return emptyArray()
    val bmpFrameResult = ImageConvertUtils.getInstance().getUpRightBitmap(image)
    val inputSize = TF_OD_API_INPUT_SIZE
    val helper = FaceHelper()

    val faces = try {
      rawFaces.map {
        val bmpFaceResult = extractAlignedFaceBitmap(bmpFrameResult, it, inputSize)
        val embedding = try {
          helper.computeEmbedding(bmpFaceResult, withShadowAugs = false)
        } finally {
          if (!bmpFaceResult.isRecycled) bmpFaceResult.recycle()
        }
        val arrayData: Array<String> = embedding?.map { v -> v.toString() }?.toTypedArray() ?: emptyArray()
        HybridFace(
          it, config,
          base64 = "",
          data = arrayData,
          message = "Successfully Get Face"
        )
      }.toTypedArray<HybridFaceSpec>()
    } finally {
      if (!bmpFrameResult.isRecycled) bmpFrameResult.recycle()
    }

    return faces
  }

  override fun dispose() {
    faceDetector.close()
    orientationManager.stopDeviceOrientationListener()

    super.dispose()
  }
}
`,
      'utf8'
    );
  }

  // 4. HybridFaceScannerOutput.kt
  const hybridOutputPath = path.join(baseDir, 'HybridFaceScannerOutput.kt');
  if (fs.existsSync(hybridOutputPath)) {
    fs.writeFileSync(
      hybridOutputPath,
      `package com.margelo.nitro.visioncamerafacedetection

import android.util.Size
import androidx.annotation.OptIn
import androidx.camera.core.ExperimentalGetImage
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.common.internal.ImageConvertUtils
import com.google.mlkit.vision.face.FaceDetection
import com.margelo.nitro.NitroModules
import com.margelo.nitro.camera.CameraOrientation
import com.margelo.nitro.camera.HybridCameraOutputSpec
import com.margelo.nitro.camera.MediaType
import com.margelo.nitro.camera.MirrorMode
import com.margelo.nitro.camera.extensions.surfaceRotation
import com.margelo.nitro.camera.public.NativeCameraOutput
import com.margelo.nitro.visioncamerafacedetection.extensions.FaceHelper
import com.margelo.nitro.visioncamerafacedetection.extensions.TF_OD_API_INPUT_SIZE
import com.margelo.nitro.visioncamerafacedetection.extensions.extractAlignedFaceBitmap
import com.margelo.nitro.visioncamerafacedetection.extensions.toMLFaceDetectorOptions
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

class HybridFaceScannerOutput(
  private val options: FaceScannerOutputOptions,
) : HybridCameraOutputSpec(),
  ImageAnalysis.Analyzer,
  NativeCameraOutput {
  override val mediaType: MediaType = MediaType.VIDEO
  override val mirrorMode: MirrorMode = MirrorMode.AUTO
  override var outputOrientation: CameraOrientation = CameraOrientation.UP
    set(value) {
      field = value
      imageAnalysis?.targetRotation = value.surfaceRotation
    }
  override val currentResolution: com.margelo.nitro.camera.Size?
    get() = com.margelo.nitro.camera.Size(960.0, 720.0)
  private val context =
    NitroModules.applicationContext ?: throw Error("Face Scanner - No Context available!")
  private val orientationManager = FaceDetectorOrientation.get(context.applicationContext)
  private val runLandmarks = options.runLandmarks ?: false
  private val runContours = options.runContours ?: false
  private val runClassifications = options.runClassifications ?: false
  private val trackingEnabled = options.trackingEnabled ?: false
  private val autoMode = options.autoMode ?: false
  private val cameraFacing: CameraPosition = options.cameraFacing ?: CameraPosition.FRONT
  private val windowWidth = options.windowWidth ?: 1.0
  private val windowHeight = options.windowHeight ?: 1.0
  private val faceDetector = FaceDetection.getClient(
    options.toMLFaceDetectorOptions()
  )
  private val faceHelper = FaceHelper()
  private var isBusy = AtomicBoolean(false)
  private val analyzerExecutor = Executors.newSingleThreadExecutor()
  private val callbackExecutor = Executors.newSingleThreadExecutor()
  private val embedExecutor = Executors.newSingleThreadExecutor()
  private var isEmbeddingBusy = AtomicBoolean(false)
  private var imageAnalysis: ImageAnalysis? = null
  // Соотношение сторон 4:3 (как FRAME_ASPECT = 3/4 в портрете): в 2.25x больше пикселей, чем 640x480,
  // и достаточно быстро для плавных 25-30 FPS трекинга без моргания рамок.
  private val preferredAnalysisResolution = Size(960, 720)
  private val embeddingMinIntervalMs = 160L
  private var lastEmbeddingAtMs = 0L
  private val perFaceCache = ConcurrentHashMap<Int, Array<String>>()
  private val perFaceSeenAt = ConcurrentHashMap<Int, Long>()

  override fun createUseCase(
    mirrorMode: MirrorMode,
    config: NativeCameraOutput.Config,
  ): NativeCameraOutput.PreparedUseCase {
    val resolutionStrategy =
      if (options.outputResolution == FaceDetectorOutputResolution.FULL) {
        ResolutionStrategy.HIGHEST_AVAILABLE_STRATEGY
      } else {
        ResolutionStrategy(
          preferredAnalysisResolution,
          ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER
        )
      }
    val resolutionSelector =
      ResolutionSelector
        .Builder()
        .setResolutionStrategy(resolutionStrategy)
        .setAllowedResolutionMode(ResolutionSelector.PREFER_CAPTURE_RATE_OVER_HIGHER_RESOLUTION)
        .build()
    val imageAnalysis =
      ImageAnalysis
        .Builder()
        .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_YUV_420_888)
        .setOutputImageRotationEnabled(false)
        .setResolutionSelector(resolutionSelector)
        .setImageQueueDepth(1)
        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
        .build()
    return NativeCameraOutput.PreparedUseCase(imageAnalysis, {
      this.imageAnalysis = imageAnalysis
      imageAnalysis.setAnalyzer(analyzerExecutor, this)
    })
  }

  override fun dispose() {
    orientationManager.stopDeviceOrientationListener()
    faceDetector.close()
    analyzerExecutor.shutdownNow()
    callbackExecutor.shutdownNow()
    embedExecutor.shutdownNow()
  }

  @OptIn(ExperimentalGetImage::class)
  override fun analyze(imageProxy: ImageProxy) {
    try {
      if (!isBusy.compareAndSet(false, true)) {
        imageProxy.close()
        return
      }

      val mediaImage = imageProxy.image
      if (mediaImage == null) {
        imageProxy.close()
        isBusy.set(false)
        options.onError(Error("ImageProxy does not have an Image!"))
        return
      }
      val inputImage = InputImage.fromMediaImage(mediaImage, imageProxy.imageInfo.rotationDegrees)
      val width = inputImage.height.toDouble()
      val height = inputImage.width.toDouble()
      val scaleX = if (autoMode) windowWidth / width else 1.0
      val scaleY = if (autoMode) windowHeight / height else 1.0
      val config = FaceProcessConfig(
        width,
        height,
        scaleX,
        scaleY,
        runLandmarks,
        runContours,
        runClassifications,
        trackingEnabled,
        autoMode,
        cameraFacing,
        orientation = orientationManager.orientation
      )
      faceDetector
        .process(inputImage)
        .addOnSuccessListener(callbackExecutor) { faces ->
          val nowMs = System.currentTimeMillis()
          // Чистим устаревший кэш лиц (если лица не было > 2 сек), но не стираем кэш из-за 1 пропущенного кадра.
          val staleCutoff = nowMs - 2000L
          val it = perFaceSeenAt.entries.iterator()
          while (it.hasNext()) {
            val e = it.next()
            if (e.value < staleCutoff) {
              perFaceCache.remove(e.key)
              it.remove()
            }
          }

          if (faces.isEmpty()) {
            options.onFaceScanned(emptyArray())
            return@addOnSuccessListener
          }

          var hasNewFace = false
          for (idx in faces.indices) {
            val cacheKey = faces[idx].trackingId ?: -(idx + 1)
            perFaceSeenAt[cacheKey] = nowMs
            if (!perFaceCache.containsKey(cacheKey)) {
              hasNewFace = true
            }
          }

          val shouldRefreshEmbedding =
            hasNewFace || (nowMs - lastEmbeddingAtMs >= embeddingMinIntervalMs)

          // Вырезаем маленькие 112x112 кропы здесь и сразу отдаем кадр, а тяжелый прогон TFLite
          // делаем асинхронно в embedExecutor - так CameraX и ML Kit работают без задержек и морганий.
          if (shouldRefreshEmbedding && isEmbeddingBusy.compareAndSet(false, true)) {
            try {
              val frameBmp = ImageConvertUtils.getInstance().getUpRightBitmap(inputImage)
              val inputSize = TF_OD_API_INPUT_SIZE
              val crops = try {
                faces.mapIndexed { idx, face ->
                  val cacheKey = face.trackingId ?: -(idx + 1)
                  Pair(cacheKey, extractAlignedFaceBitmap(frameBmp, face, inputSize))
                }
              } finally {
                if (!frameBmp.isRecycled) frameBmp.recycle()
              }
              lastEmbeddingAtMs = nowMs
              embedExecutor.execute {
                try {
                  for ((cacheKey, bmpFaceResult) in crops) {
                    val embedding = try {
                      faceHelper.computeEmbedding(bmpFaceResult, withShadowAugs = false)
                    } finally {
                      if (!bmpFaceResult.isRecycled) bmpFaceResult.recycle()
                    }
                    if (embedding != null) {
                      perFaceCache[cacheKey] = embedding.map { value -> value.toString() }.toTypedArray()
                      perFaceSeenAt[cacheKey] = System.currentTimeMillis()
                    }
                  }
                } catch (_: Throwable) {
                  for ((_, bmp) in crops) {
                    if (!bmp.isRecycled) bmp.recycle()
                  }
                } finally {
                  isEmbeddingBusy.set(false)
                }
              }
            } catch (_: Throwable) {
              isEmbeddingBusy.set(false)
            }
          }

          val hybridFaces =
            faces
              .mapIndexed { idx, face ->
                val cacheKey = face.trackingId ?: -(idx + 1)
                val faceData = perFaceCache[cacheKey] ?: emptyArray()
                HybridFace(
                  face, config,
                  base64 = "",
                  data = faceData,
                  message = "Successfully Get Face"
                )
              }
              .toTypedArray<HybridFaceSpec>()
          options.onFaceScanned(hybridFaces)
        }.addOnFailureListener(callbackExecutor) { error ->
          options.onError(error)
        }.addOnCompleteListener(callbackExecutor) {
          imageProxy.close()
          isBusy.set(false)
        }
    } catch (error: Throwable) {
      imageProxy.close()
      isBusy.set(false)
      options.onError(error)
    }
  }
}
`,
      'utf8'
    );
  }
}

// Release-подпись: ключ и пароли лежат вне репозитория. Путь к properties-файлу
// (storeFile, storePassword, keyAlias, keyPassword) берется из переменной окружения
// PREPODGO_SIGNING_PROPERTIES или из локального файла signing.local.properties
// (ключ signingProperties), который не попадает в git. Без них release
// собирается с отладочным ключом, как в шаблоне Expo.
const RELEASE_SIGNING_GRADLE = `__MARKER__: локальный release-ключ (v2 + v3)
def prepodgoSigningProps = null
def prepodgoSigningPath = System.getenv('PREPODGO_SIGNING_PROPERTIES')
def prepodgoLocalSigning = new File(rootDir.parentFile, 'signing.local.properties')
if (!prepodgoSigningPath && prepodgoLocalSigning.exists()) {
    def local = new Properties()
    prepodgoLocalSigning.withInputStream { local.load(it) }
    prepodgoSigningPath = local.getProperty('signingProperties')
}
if (prepodgoSigningPath && new File(prepodgoSigningPath).exists()) {
    prepodgoSigningProps = new Properties()
    new File(prepodgoSigningPath).withInputStream { prepodgoSigningProps.load(it) }
}
android {
    signingConfigs {
        if (prepodgoSigningProps != null) {
            release {
                storeFile file(prepodgoSigningProps.getProperty('storeFile'))
                storePassword prepodgoSigningProps.getProperty('storePassword')
                keyAlias prepodgoSigningProps.getProperty('keyAlias')
                keyPassword prepodgoSigningProps.getProperty('keyPassword')
                enableV1Signing false
                enableV2Signing true
                enableV3Signing true
            }
        }
    }
    buildTypes {
        release {
            if (prepodgoSigningProps != null) {
                signingConfig signingConfigs.release
            } else {
                logger.warn('PrepodGo: release-ключ не найден, APK будет подписан отладочным ключом')
            }
        }
    }
}
`;

module.exports = function withTfliteModel(config) {
  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const src = path.join(cfg.modRequest.projectRoot, 'assets', 'models');
      const dest = path.join(cfg.modRequest.platformProjectRoot, 'app', 'src', 'main', 'assets');
      const hasArcFace = fs.existsSync(path.join(src, 'w600k_mbf.tflite'));

      if (fs.existsSync(src)) {
        fs.mkdirSync(dest, { recursive: true });
        for (const stale of ['mobilefacenet.tflite', 'facenet_512.tflite']) {
          if (hasArcFace) {
            const staleDest = path.join(dest, stale);
            if (fs.existsSync(staleDest)) fs.unlinkSync(staleDest);
          }
        }
        for (const name of fs.readdirSync(src)) {
          if (!name.endsWith('.tflite')) continue;
          if (hasArcFace && (name === 'mobilefacenet.tflite' || name === 'facenet_512.tflite')) {
            continue;
          }
          fs.copyFileSync(path.join(src, name), path.join(dest, name));
        }
      }

      try {
        patchVisionCameraFaceDetection(cfg.modRequest.projectRoot);
      } catch (e) {
        console.warn('withTfliteModel: не удалось пропатчить vision-camera-face-detection', e);
      }
      return cfg;
    },
  ]);

  config = withAppBuildGradle(config, (cfg) => {
    const marker = '// withTfliteModel';
    if (cfg.modResults.language === 'groovy' && !cfg.modResults.contents.includes(marker)) {
      cfg.modResults.contents +=
        '\n' + marker + ': .tflite не сжимать\n' +
        'android {\n' +
        '    androidResources {\n' +
        "        noCompress 'tflite'\n" +
        '    }\n' +
        '}\n';
    }
    const signingMarker = '// withReleaseSigning';
    if (cfg.modResults.language === 'groovy' && !cfg.modResults.contents.includes(signingMarker)) {
      cfg.modResults.contents += '\n' + RELEASE_SIGNING_GRADLE.replace('__MARKER__', signingMarker);
    }
    return cfg;
  });

  config = withGradleProperties(config, (cfg) => {
    const desired = {
      'expo.useLegacyPackaging': 'false',
      'expo.gif.enabled': 'false',
      'expo.webp.enabled': 'false',
      'EX_DEV_CLIENT_NETWORK_INSPECTOR': 'false',
    };
    for (const [key, value] of Object.entries(desired)) {
      const existing = cfg.modResults.find((item) => item.type === 'property' && item.key === key);
      if (existing) existing.value = value;
      else cfg.modResults.push({ type: 'property', key, value });
    }
    return cfg;
  });

  return config;
};
