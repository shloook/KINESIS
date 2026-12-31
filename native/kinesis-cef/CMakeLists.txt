cmake_minimum_required(VERSION 3.21)

if(POLICY CMP0219)
  cmake_policy(SET CMP0219 NEW)
endif()

if(APPLE)
  project(kinesis_cef LANGUAGES C CXX OBJCXX)
else()
  project(kinesis_cef LANGUAGES C CXX)
endif()

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
option(KINESIS_ALLOW_TEST_ENV "Allow KINESIS_MOCK_KEYCHAIN and KINESIS_SMOKE_TEST env overrides" OFF)
if(APPLE)
  set(CMAKE_OBJCXX_STANDARD 20)
  set(CMAKE_OBJCXX_STANDARD_REQUIRED ON)
endif()
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

if(NOT DEFINED CEF_ROOT)
  message(FATAL_ERROR "CEF_ROOT must point to the extracted CEF binary distribution.")
endif()

# Normalize Windows backslashes before CEF macros expand paths.
file(TO_CMAKE_PATH "${CEF_ROOT}" CEF_ROOT)
string(REPLACE "\\" "/" CEF_ROOT "${CEF_ROOT}")

# CEF's cef_variables.cmake only checks CMAKE_HOST_SYSTEM_PROCESSOR == "arm64",
# missing Linux "aarch64" and cross-compiled targets, which otherwise injects -m64.
if(NOT DEFINED PROJECT_ARCH)
  set(_kinesis_arch_hint "")
  if(APPLE AND CMAKE_OSX_ARCHITECTURES)
    set(_kinesis_arch_hint "${CMAKE_OSX_ARCHITECTURES}")
  elseif(CMAKE_GENERATOR_PLATFORM)
    set(_kinesis_arch_hint "${CMAKE_GENERATOR_PLATFORM}")
  elseif(DEFINED ENV{VSCMD_ARG_TGT_ARCH} AND NOT "$ENV{VSCMD_ARG_TGT_ARCH}" STREQUAL "")
    set(_kinesis_arch_hint "$ENV{VSCMD_ARG_TGT_ARCH}")
  elseif(CMAKE_SYSTEM_PROCESSOR)
    set(_kinesis_arch_hint "${CMAKE_SYSTEM_PROCESSOR}")
  elseif(CMAKE_CXX_COMPILER_ARCHITECTURE_ID)
    set(_kinesis_arch_hint "${CMAKE_CXX_COMPILER_ARCHITECTURE_ID}")
  endif()

  if(_kinesis_arch_hint MATCHES "(arm64|ARM64|aarch64|AARCH64)")
    set(PROJECT_ARCH "arm64")
  elseif(_kinesis_arch_hint MATCHES "(x86_64|AMD64|amd64|x64|X64)")
    set(PROJECT_ARCH "x86_64")
  endif()
endif()

set(CMAKE_MODULE_PATH ${CMAKE_MODULE_PATH} "${CEF_ROOT}/cmake")
find_package(CEF REQUIRED)

# Normalize CEF path outputs so macro expansion never interprets Windows backslashes as escapes.
if(DEFINED CEF_LIBCEF_DLL_WRAPPER_PATH)
  file(TO_CMAKE_PATH "${CEF_LIBCEF_DLL_WRAPPER_PATH}" CEF_LIBCEF_DLL_WRAPPER_PATH)
  string(REPLACE "\\" "/" CEF_LIBCEF_DLL_WRAPPER_PATH "${CEF_LIBCEF_DLL_WRAPPER_PATH}")
endif()
if(DEFINED CEF_LIB_DEBUG)
  file(TO_CMAKE_PATH "${CEF_LIB_DEBUG}" CEF_LIB_DEBUG)
  string(REPLACE "\\" "/" CEF_LIB_DEBUG "${CEF_LIB_DEBUG}")
endif()
if(DEFINED CEF_LIB_RELEASE)
  file(TO_CMAKE_PATH "${CEF_LIB_RELEASE}" CEF_LIB_RELEASE)
  string(REPLACE "\\" "/" CEF_LIB_RELEASE "${CEF_LIB_RELEASE}")
endif()

# Defensively strip x86-64 flags if not targeting x86_64 (e.g. ARM64/aarch64, MSVC, or macOS arm64).
set(_kinesis_allow_m64 OFF)
if(NOT MSVC AND (CMAKE_SYSTEM_PROCESSOR MATCHES "^(x86_64|AMD64|amd64)$"))
  if((NOT PROJECT_ARCH OR PROJECT_ARCH STREQUAL "x86_64") AND (NOT APPLE OR NOT CMAKE_OSX_ARCHITECTURES MATCHES "arm64"))
    set(_kinesis_allow_m64 ON)
  endif()
endif()
if(NOT _kinesis_allow_m64)
  foreach(_flag_var
      CEF_COMPILER_FLAGS
      CEF_C_COMPILER_FLAGS
      CEF_CXX_COMPILER_FLAGS
      CEF_LINKER_FLAGS
      CEF_EXE_LINKER_FLAGS
      CEF_SHARED_LINKER_FLAGS)
    if(DEFINED ${_flag_var})
      list(REMOVE_ITEM ${_flag_var} -m64 -march=x86-64 -mtune=generic)
    endif()
  endforeach()
  foreach(_str_flag_var CMAKE_C_FLAGS CMAKE_CXX_FLAGS CMAKE_EXE_LINKER_FLAGS CMAKE_SHARED_LINKER_FLAGS)
    if(DEFINED ${_str_flag_var})
      string(REGEX REPLACE "(^| )-m64( |$)" " " ${_str_flag_var} "${${_str_flag_var}}")
      string(REGEX REPLACE "(^| )-march=x86-64( |$)" " " ${_str_flag_var} "${${_str_flag_var}}")
      string(STRIP "${${_str_flag_var}}" ${_str_flag_var})
    endif()
  endforeach()
endif()

# Build official CEF C++ wrapper static library
add_subdirectory(${CEF_LIBCEF_DLL_WRAPPER_PATH} libcef_dll_wrapper)

if(APPLE)
  # Main macOS Chromium/CEF browser executable
  add_executable(KinesisCef
    main.mm
    platform_mac.mm
    kinesis_client.mm
  )

  target_include_directories(KinesisCef PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}"
    "${CEF_ROOT}"
  )
  if(KINESIS_ALLOW_TEST_ENV)
    target_compile_definitions(KinesisCef PRIVATE KINESIS_ALLOW_TEST_ENV=1)
  endif()

  target_compile_options(KinesisCef PRIVATE
    -fobjc-arc
    -Wno-deprecated-declarations
    -Wno-nullability-completeness
  )

  target_link_libraries(KinesisCef PRIVATE
    libcef_dll_wrapper
    "-framework AppKit"
    "-framework AVFoundation"
    "-framework Cocoa"
    "-framework Foundation"
    "-framework Security"
    "-framework Speech"
    "-framework UniformTypeIdentifiers"
    "-framework CoreGraphics"
  )

  set_target_properties(KinesisCef PROPERTIES
    RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/out"
  )

  # Helper subprocess executable (Renderer, GPU, Plugin, Alerts)
  add_executable(KinesisCefHelper
    kinesis_helper.cc
  )

  target_include_directories(KinesisCefHelper PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}"
    "${CEF_ROOT}"
  )

  target_compile_options(KinesisCefHelper PRIVATE
    -Wno-deprecated-declarations
  )

  target_link_libraries(KinesisCefHelper PRIVATE
    libcef_dll_wrapper
    "-framework AppKit"
    "-framework Cocoa"
    "-framework Foundation"
  )

  set_target_properties(KinesisCefHelper PROPERTIES
    RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/out"
  )

elseif(WIN32)
  # Declare official CEF imported library target (libcef.lib)
  if(POLICY CMP0219)
    cmake_policy(SET CMP0219 NEW)
  endif()
  string(REPLACE "\\" "/" CEF_LIB_DEBUG "${CEF_LIB_DEBUG}")
  string(REPLACE "\\" "/" CEF_LIB_RELEASE "${CEF_LIB_RELEASE}")
  ADD_LOGICAL_TARGET("libcef_lib" "${CEF_LIB_DEBUG}" "${CEF_LIB_RELEASE}")
  # kinesis_client.mm is pure standard C++ with zero Objective-C syntax
  set_source_files_properties(kinesis_client.mm PROPERTIES LANGUAGE CXX)

  add_executable(Kinesis WIN32
    kinesis_main_cross.cc
    platform_win.cpp
    kinesis_client.mm
  )
  SET_EXECUTABLE_TARGET_PROPERTIES(Kinesis)

  target_include_directories(Kinesis PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}"
    "${CEF_ROOT}"
  )
  if(KINESIS_ALLOW_TEST_ENV)
    target_compile_definitions(Kinesis PRIVATE KINESIS_ALLOW_TEST_ENV=1)
  endif()

  target_link_libraries(Kinesis PRIVATE
    libcef_lib
    libcef_dll_wrapper
    ${CEF_STANDARD_LIBS}
    bcrypt
    comdlg32
    crypt32
    ole32
    shell32
    shlwapi
    winspool
    ws2_32
  )

  set_target_properties(Kinesis PROPERTIES
    RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/out"
  )

  add_executable(KinesisCefHelper WIN32
    kinesis_helper.cc
  )
  SET_EXECUTABLE_TARGET_PROPERTIES(KinesisCefHelper)

  target_include_directories(KinesisCefHelper PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}"
    "${CEF_ROOT}"
  )

  target_link_libraries(KinesisCefHelper PRIVATE
    libcef_lib
    libcef_dll_wrapper
    ${CEF_STANDARD_LIBS}
  )

  set_target_properties(KinesisCefHelper PROPERTIES
    RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/out"
  )

else()
  # Linux (X11 / Wayland via CEF Views + optional libsecret keyring)
  if(POLICY CMP0219)
    cmake_policy(SET CMP0219 NEW)
  endif()
  string(REPLACE "\\" "/" CEF_LIB_DEBUG "${CEF_LIB_DEBUG}")
  string(REPLACE "\\" "/" CEF_LIB_RELEASE "${CEF_LIB_RELEASE}")
  ADD_LOGICAL_TARGET("libcef_lib" "${CEF_LIB_DEBUG}" "${CEF_LIB_RELEASE}")
  find_package(PkgConfig QUIET)
  set_source_files_properties(kinesis_client.mm PROPERTIES LANGUAGE CXX)

  add_executable(Kinesis
    kinesis_main_cross.cc
    platform_linux.cpp
    kinesis_client.mm
  )
  SET_EXECUTABLE_TARGET_PROPERTIES(Kinesis)

  target_include_directories(Kinesis PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}"
    "${CEF_ROOT}"
  )
  if(KINESIS_ALLOW_TEST_ENV)
    target_compile_definitions(Kinesis PRIVATE KINESIS_ALLOW_TEST_ENV=1)
  endif()

  target_link_libraries(Kinesis PRIVATE
    libcef_lib
    libcef_dll_wrapper
    ${CEF_STANDARD_LIBS}
    pthread
    dl
  )

  if(PkgConfig_FOUND)
    pkg_check_modules(LIBSECRET libsecret-1)
    if(LIBSECRET_FOUND)
      target_compile_definitions(Kinesis PRIVATE KINESIS_HAVE_LIBSECRET=1)
      target_include_directories(Kinesis PRIVATE ${LIBSECRET_INCLUDE_DIRS})
      target_link_libraries(Kinesis PRIVATE ${LIBSECRET_LIBRARIES})
    endif()
  endif()

  set_target_properties(Kinesis PROPERTIES
    RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/out"
    BUILD_RPATH "$ORIGIN"
    INSTALL_RPATH "$ORIGIN"
  )

  add_executable(KinesisCefHelper
    kinesis_helper.cc
  )
  SET_EXECUTABLE_TARGET_PROPERTIES(KinesisCefHelper)

  target_include_directories(KinesisCefHelper PRIVATE
    "${CMAKE_CURRENT_SOURCE_DIR}"
    "${CEF_ROOT}"
  )

  target_link_libraries(KinesisCefHelper PRIVATE
    libcef_lib
    libcef_dll_wrapper
    ${CEF_STANDARD_LIBS}
    pthread
    dl
  )

  set_target_properties(KinesisCefHelper PROPERTIES
    RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}/out"
    BUILD_RPATH "$ORIGIN"
    INSTALL_RPATH "$ORIGIN"
  )
endif()
