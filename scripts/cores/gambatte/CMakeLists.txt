# Gambatte (libretro's port) as a shared library for iOS and Android – the sources and defines of its
# Makefile.libretro / Makefile.common, built with CMake so one toolchain file serves all three cores.
cmake_minimum_required(VERSION 3.16)
project(gambatte_libretro C CXX)
set(GB ${CMAKE_CURRENT_LIST_DIR}/../../../_ref/gb)
set(CORE ${GB}/libgambatte/src)
set(LRC ${GB}/libgambatte/libretro-common)
file(GLOB CORE_SRC ${CORE}/*.cpp ${CORE}/mem/*.cpp ${CORE}/sound/*.cpp ${CORE}/video/*.cpp)
list(FILTER CORE_SRC EXCLUDE REGEX ".*/(file|file_zip|statesaver_file)\\.cpp$")
# Not built: libgambatte/libretro/cc_resampler.c and .h (the "Convoluted Cosine Resampler" is GPL-3, Gambatte is
# GPL-2.0-only). The core's default sinc resampler (blipper.c, MIT) does the audio; resampler/ holds souldew's own
# header with the same names and a box decimator for the fallback path. libretro.cpp is compiled from a copy in the
# build folder, next to that header, so its #include "cc_resampler.h" picks souldew's (a quoted include looks in the
# including file's folder first) – the source itself stays unchanged.
set(LR_DIR ${CMAKE_CURRENT_BINARY_DIR}/libretro-src)
configure_file(${GB}/libgambatte/libretro/libretro.cpp ${LR_DIR}/libretro.cpp COPYONLY)
configure_file(${CMAKE_CURRENT_LIST_DIR}/resampler/cc_resampler.h ${LR_DIR}/cc_resampler.h COPYONLY)
add_library(gambatte_libretro SHARED
  ${CORE_SRC}
  ${LR_DIR}/libretro.cpp
  ${GB}/libgambatte/libretro/gambatte_log.c
  ${GB}/libgambatte/libretro/blipper.c
  ${CMAKE_CURRENT_LIST_DIR}/resampler/box_decimator.c
  ${LRC}/compat/compat_posix_string.c ${LRC}/compat/compat_snprintf.c ${LRC}/compat/compat_strcasestr.c
  ${LRC}/compat/compat_strl.c ${LRC}/compat/fopen_utf8.c ${LRC}/encodings/encoding_utf.c ${LRC}/file/file_path.c
  ${LRC}/file/file_path_io.c ${LRC}/streams/file_stream.c ${LRC}/streams/file_stream_transforms.c
  ${LRC}/string/stdstring.c ${LRC}/time/rtime.c ${LRC}/vfs/vfs_implementation.c)
target_include_directories(gambatte_libretro BEFORE PRIVATE ${LR_DIR})
target_include_directories(gambatte_libretro PRIVATE ${CORE} ${GB}/libgambatte/include ${GB}/common ${GB}/common/resample ${GB}/libgambatte/libretro ${LRC}/include)
target_compile_definitions(gambatte_libretro PRIVATE __LIBRETRO__ HAVE_STDINT_H HAVE_INTTYPES_H VIDEO_RGB565)
target_compile_options(gambatte_libretro PRIVATE $<$<COMPILE_LANGUAGE:CXX>:-fno-exceptions -fno-rtti> -O2 -Wno-everything)
set_target_properties(gambatte_libretro PROPERTIES PREFIX "" CXX_STANDARD 11)
