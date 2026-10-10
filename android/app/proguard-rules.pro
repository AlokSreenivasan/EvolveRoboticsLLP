# Add project specific ProGuard rules here.
# By default, the flags in this file are appended to flags specified
# in the SDK proguard-android-optimize.txt
# You can edit the include path and order by changing the proguardFiles
# directive in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# React Native (native modules / TurboModules / Hermes)
-keep,allowobfuscation @interface com.facebook.proguard.annotations.DoNotStrip
-keep,allowobfuscation @interface com.facebook.proguard.annotations.DoNotStripAny
-keep @com.facebook.proguard.annotations.DoNotStrip class *
-keepclassmembers class * {
    @com.facebook.proguard.annotations.DoNotStrip *;
}
-keep @com.facebook.proguard.annotations.DoNotStripAny class * {
    *;
}
-keep @com.facebook.jni.annotations.DoNotStrip class *
-keepclassmembers class * {
    @com.facebook.jni.annotations.DoNotStrip *;
}
-keep @com.facebook.jni.annotations.DoNotStripAny class * {
    *;
}
-keep class * implements com.facebook.react.bridge.JavaScriptModule { *; }
-keep class * implements com.facebook.react.bridge.NativeModule { *; }
-keepclassmembers,includedescriptorclasses class * { native <methods>; }
-keepclassmembers class *  { @com.facebook.react.uimanager.annotations.ReactProp <methods>; }
-keepclassmembers class *  { @com.facebook.react.uimanager.annotations.ReactPropGroup <methods>; }
-dontwarn com.facebook.react.**
-keep,includedescriptorclasses class com.facebook.react.bridge.** { *; }
-keep,includedescriptorclasses class com.facebook.react.turbomodule.core.** { *; }
-keep,includedescriptorclasses class com.facebook.react.internal.turbomodule.core.** { *; }
-keep class com.facebook.jni.** { *; }

# okio / yoga
-keep class sun.misc.Unsafe { *; }
-dontwarn java.nio.file.*
-dontwarn org.codehaus.mojo.animal_sniffer.IgnoreJRERequirement
-dontwarn okio.**
-keep,allowobfuscation @interface com.facebook.yoga.annotations.DoNotStrip
-keep @com.facebook.yoga.annotations.DoNotStrip class *
-keepclassmembers class * {
    @com.facebook.yoga.annotations.DoNotStrip *;
}

# Reanimated, Gesture Handler, screens, svg, vector icons, Firebase, and Play services
# ship their own consumer keep rules. Package-wide -keep rules here block R8 from
# renaming most of the DEX and hold obfuscation near 50%.

# react-native-config reads BuildConfig fields by name.
# R8 otherwise deletes com.evolve.BuildConfig after inlining, so release
# builds lose env values and React Native logs "Could not find BuildConfig".
-keep class com.lugg.RNCConfig.** { *; }
-keep class com.evolve.BuildConfig { *; }

# libreact_devsupportjni.so resolves these by name when InspectorFlags loads,
# including in release. R8 treats them as unused and strips them, which crashes
# the process immediately after launch (ClassNotFoundException).
-keep class com.facebook.react.devsupport.CxxInspectorPackagerConnection { *; }
-keep class com.facebook.react.devsupport.CxxInspectorPackagerConnection$* { *; }

# Crashlytics retrace needs file and line attributes
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
