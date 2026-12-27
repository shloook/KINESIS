cmake_minimum_required(VERSION 3.21)

if(APPLE)
  project(kinesis_cef LANGUAGES C CXX OBJCXX)
else()
  project(kinesis_cef LANGUAGES C CXX)
endif()

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(APPLE)
  set(CMAKE_OBJCXX_STANDARD 20)
  set(CMAKE_OBJCXX_STANDARD_REQUIRED ON)
endif()
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

if(NOT DEFINED CEF_ROOT)
  message(FATAL_ERROR "CEF_ROOT must point to the extracted CEF binary distribution.")
endif()

set(CMAKE_MODULE_PATH ${CMAKE_MODULE_PATH} "${CEF_ROOT}/cmake")
find_package(CEF REQUIRED)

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
